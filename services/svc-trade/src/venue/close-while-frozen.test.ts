/** A frozen account has no trading key left. Its owner still gets out of a trade: with the wallet's own signature for that one order. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { signedClose, signedCloseBeside, signedPayBack, signedTakeBack } from '@intafaced/contracts/signed-close';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import {
  PRACTICE_VENUE_ID,
  type PlaceUserOrderIntent,
  subAccountTransferAssetOf,
  type PreparedVenueAction,
  type VenueIntent,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import type { TestVenueTypedData } from '@intafaced/venue-sim';
import { PracticeStore, PracticeVenue } from '@intafaced/venue-practice';
import { ActionGuards } from './action-guard.js';
import { InMemoryPositionOpenings } from './position-openings.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { heldInFreeze, MemoryTradingRestrictionRead } from './trading-restriction.js';
import { UserVenueDoor } from './user-venue-door.js';
import { requestLane } from './venue-lane.js';
import { MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';

const a = parseAmount;
const START = Date.parse('2026-12-31T12:00:00.000Z');
const ETH = 'ETH-PERP';
const COIN = 'BTC-USDC';
const USER = '11111111-1111-4111-8111-1111111c105e';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333c105e',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(START + 6_000_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet close while frozen')));
const session = privateKeyToAccount(keccak256(toHex('intafaced TEST session close while frozen')));
const owner = wallet.address.toLowerCase();
const byWallet = { role: 'owner' as const, address: owner };
const byKey = { role: 'agent' as const, address: session.address.toLowerCase() };
const signed = async (prepared: PreparedVenueAction): Promise<VenueSignature> => {
  const { signer } = prepared;
  const signature = await (signer.role === 'agent' ? session : wallet).signTypedData(prepared.typedData as TestVenueTypedData);
  return { digest: prepared.digest, signature, signedBy: signer.address };
};
const BUILDER = '0x00000000000000000000000000000000000000b3';
const FROZEN = { code: 'trade.account_frozen_self' };

let clock = START;
let made = 0;
/** What becomes of an answer of the exchange on its way back. */
let wire: 'open' | 'answer lost';
/** It never gets there, and nobody hears that. */
let lose = false;
let sent: string[];
let store: PracticeStore;
let practice: PracticeVenue;
let restriction: MemoryTradingRestrictionRead;
let wallets: MemoryWalletConnectionGate;
let actions: InMemoryPreparedActionStore;
let door: UserVenueDoor;
let stopped: boolean;

const order = (over: Partial<PlaceUserOrderIntent>): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: ETH,
  side: 'buy',
  type: 'market',
  amount: a('2'),
  price: a('3100'),
  timeInForce: 'IOC',
  reduceOnly: false,
  builderFee: null,
  clientOrderKey: `order:${owner}:eth:${(made += 1)}`,
  ...over,
});
const close = (amount: string, over: Partial<PlaceUserOrderIntent> = {}) =>
  order({ side: 'sell', amount: a(amount), price: a('2900'), reduceOnly: true, ...over });
const account = { venueId: 'practice', owner, subAccount: null };
const held = async () => {
  const { value } = await practice.positions(account, { fresh: true });
  return value.map(({ side, size }) => `${side} ${formatAmount(size)}`);
};
const press = async (intent: PlaceUserOrderIntent, signer: typeof byWallet | typeof byKey = byWallet) => {
  const { actionKey, prepared } = await door.prepare(principal, { owner, signer, intent });
  return door.submit(principal, actionKey, await signed(prepared));
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  [clock, wire, sent, lose, stopped] = [START, 'open', [], false, false];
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
      { coin: 'BTC', dex: null, szDecimals: 5, maxLeverage: 40, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 40 }] },
    ],
    start: a('100000'),
    lends: true,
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
  const submit = async (prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome> => {
    if (lose) return { definite: false, reason: 'connection_lost' };
    sent.push(prepared.nonce);
    const answer = await practice.submit(prepared, signature);
    return wire === 'open' ? answer : { definite: false, reason: 'connection_lost' };
  };
  const venue = new Proxy(practice, {
    get(target, name, receiver) {
      if (name === 'submit') return submit;
      const value = Reflect.get(target, name, receiver) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  const listings = new MemoryVenueListingStore();
  for (const symbol of [ETH, COIN])
    await listings.appendListing({
      venueId: 'practice',
      symbol,
      version: 1,
      change: 'listing',
      opensAt: new Date('2026-01-01T00:00:00.000Z'),
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:practice:${symbol}`,
      proposerId: 'TEST fixture',
      approverId: 'TEST fixture approval',
      executorId: 'TEST fixture',
      reason: 'TEST fixture listing',
      recordedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  restriction = new MemoryTradingRestrictionRead();
  wallets = new MemoryWalletConnectionGate();
  wallets.connect(USER, owner);
  actions = new InMemoryPreparedActionStore();
  door = new UserVenueDoor({
    connect: async () => venue,
    appEnv: 'test',
    store: actions,
    stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
    builder: { address: BUILDER, feeBps: a('1') },
    guards: new ActionGuards({ seed: 'intafaced unit TEST close while frozen', openings: new InMemoryPositionOpenings() }),
    now: () => new Date(clock),
    listings: new StoreVenueRoutingGate(listings),
    ordersPageMax: 50,
    slippageCapBps: 500,
    closeSlippageBps: 1000,
    scheduledCancelTimeouts: [30, 60],
    newOrders: { stands: async () => stopped },
    tradingRestriction: restriction,
    walletConnection: wallets,
    strategyRuns: true,
  });
  const fee = await door.prepare(principal, {
    owner,
    signer: byWallet,
    intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
    actionKey: `builder-fee:${owner}:close-while-frozen`,
  });
  await door.submit(principal, fee.actionKey, await signed(fee.prepared));
  expect((await press(order({}))).outcome).toMatchObject({ accepted: true });
  expect(await held()).toEqual(['long 2']);
  sent = [];
});
afterEach(() => {
  store.close();
  vi.useRealTimers();
});

describe('in a frozen account', () => {
  // Catches: a freeze that traps somebody in a trade that loses, because every key that could close it has ended and none is given.
  it('its owner closes a part of a trade, then the rest, without any key', async () => {
    restriction.selfFrozenUsers.add(USER);
    expect(await door.status()).toMatchObject({ ownerSignsCloses: true });
    expect((await press(close('0.5'))).outcome).toMatchObject({ accepted: true });
    expect(await held()).toEqual(['long 1.5']);
    expect((await press(close('1.5'))).outcome).toMatchObject({ accepted: true });
    expect(await held()).toEqual([]);
  });

  // Catches: a loan that nobody can pay back while the account is frozen, because the wallet doesn't know our own words for it, and one that stays good for days.
  it('what the wallet is asked to sign for a loan is known as a pay-back that ends within minutes', async () => {
    restriction.selfFrozenUsers.add(USER);
    const intent = { kind: 'repay', asset: 'USDC', amount: a('50'), moveKey: 'loan:while-frozen', changes: 2 } as const;
    const { prepared } = await door.prepare(principal, { owner, signer: byWallet, intent });
    expect(signedPayBack(prepared.typedData as TestVenueTypedData, owner)).toEqual({
      ...intent,
      amount: '50',
      venue: 'practice',
      chainId: 421_614,
      nonce: prepared.nonce,
      expiresAfter: String(clock + 5 * 60_000),
    });
    // The wallet knows the exchange that lends by this name.
    expect(PRACTICE_VENUE_ID).toBe('intafaced-practice');
  });

  // Catches: a wallet of ours that doesn't know our own close, or one that says yes to an order with a word more than a close has.
  it('what the wallet is asked to sign is known as a close, and nothing else is', async () => {
    const asked = async (intent: PlaceUserOrderIntent) => {
      const { actionKey, prepared } = await door.prepare(principal, { owner, signer: byWallet, intent });
      await door.releaseUnsent(principal, actionKey);
      return signedClose(prepared.typedData as TestVenueTypedData, owner);
    };
    expect(await asked(close('0.5'))).toMatchObject({ venue: 'practice', symbol: ETH, side: 'sell', amount: '0.5', reduceOnly: true });
    expect(await asked(order({}))).toBeNull();
    expect(await asked(close('0.5', { type: 'limit', price: a('3300'), timeInForce: 'GTC' }))).toBeNull();
  });

  // Catches: a trade in an account of theirs beside the main one (a copy's) that stays open because the freeze knows only the main one, and money that leaves it.
  it('its owner closes what is open in an account beside the main one, and nothing opens or moves there', async () => {
    const pressAt = async (subAccount: string | null, intent: VenueIntent) => {
      const { actionKey, prepared } = await door.prepare(principal, { owner, subAccount, signer: byWallet, intent });
      const done = await door.submit(principal, actionKey, await signed(prepared));
      return { prepared, outcome: done.outcome };
    };
    await pressAt(null, { kind: 'create_sub_account', name: 'TEST copy', subAccountKey: 'own:sub-account:test' });
    const { subAccount } = (await practice.subAccounts(account)).value[0]!;
    const move = (direction: 'into_sub_account' | 'out_of_sub_account', amount: string): VenueIntent => ({
      kind: 'sub_account_transfer',
      subAccount,
      direction,
      asset: subAccountTransferAssetOf({}, 'USDC'),
      amount: a(amount),
      moveKey: `own:move:test:${direction}`,
    });
    await pressAt(null, move('into_sub_account', '5000'));
    // What a copy opened before the freeze. It does that with a permission of its own, which the freeze ends.
    const opened = await practice.prepare({ ...account, subAccount }, byWallet, order({ amount: a('1') }));
    expect(await practice.submit(opened, await signed(opened))).toMatchObject({ accepted: true });
    const heldBeside = async () => (await practice.positions({ ...account, subAccount }, { fresh: true })).value.length;
    expect(await heldBeside()).toBe(1);
    restriction.selfFrozenUsers.add(USER);
    await expect(pressAt(subAccount, order({ amount: a('1') }))).rejects.toMatchObject(FROZEN);
    await expect(pressAt(null, move('out_of_sub_account', '100'))).rejects.toMatchObject(FROZEN);
    const { prepared, outcome } = await pressAt(subAccount, close('1'));
    expect(outcome).toMatchObject({ accepted: true });
    expect(signedCloseBeside(prepared.typedData as TestVenueTypedData, owner)).toMatchObject({ side: 'sell', amount: '1', subAccount });
    expect([await heldBeside(), await held()]).toEqual([0, ['long 2']]);
  });

  // Catches: an opening order that slips through beside a close, or a close that opens the other side because it came second.
  it('of an order that opens and one that closes at the moment of the freeze, only the one that closes goes', async () => {
    const opens = await door.prepare(principal, { owner, signer: byWallet, intent: order({ amount: a('5') }) });
    const closes = await door.prepare(principal, { owner, signer: byWallet, intent: close('2') });
    const [open, shut] = await Promise.all([signed(opens.prepared), signed(closes.prepared)]);
    restriction.selfFrozenUsers.add(USER);
    const [first, second] = await Promise.allSettled([
      door.submit(principal, opens.actionKey, open),
      door.submit(principal, closes.actionKey, shut),
    ]);
    expect(first).toMatchObject({ status: 'rejected', reason: FROZEN });
    expect(second).toMatchObject({ status: 'fulfilled', value: { outcome: { accepted: true } } });
    expect([sent.length, await held()]).toEqual([1, []]);
    // The same order without the word that it only closes is an opening one, whoever signs it.
    await expect(press(order({ side: 'sell', price: a('2900') }))).rejects.toMatchObject(FROZEN);
  });

  // Catches: two devices, or two presses, that sell more than is held and leave a short behind.
  it('two closes of all of it at once leave nothing open, never the other side', async () => {
    restriction.selfFrozenUsers.add(USER);
    const both = await Promise.allSettled([press(close('2')), press(close('2'))]);
    expect(both.map((one) => one.status)).toContain('fulfilled');
    expect(await held()).toEqual([]);
    await press(close('2')).catch(() => undefined);
    expect(await held()).toEqual([]);
  });

  // Catches: a close that was made ready for two, and arrives when a stop or another device already closed most of it.
  it('a close that comes when less is open than it was for takes what is left, and no more', async () => {
    restriction.selfFrozenUsers.add(USER);
    const { actionKey, prepared } = await door.prepare(principal, { owner, signer: byWallet, intent: close('2') });
    const before = await practice.prepare(account, byWallet, close('1.5'));
    expect(await practice.submit(before, await signed(before))).toMatchObject({ accepted: true });
    expect(await held()).toEqual(['long 0.5']);
    await door.submit(principal, actionKey, await signed(prepared));
    expect(await held()).toEqual([]);
  });

  it('pressed twice, or sent again after its answer was lost, it closes once', async () => {
    restriction.selfFrozenUsers.add(USER);
    const { actionKey, prepared } = await door.prepare(principal, { owner, signer: byWallet, intent: close('0.5') });
    const signature = await signed(prepared);
    wire = 'answer lost';
    const [one, two] = await Promise.allSettled([
      door.submit(principal, actionKey, signature),
      door.submit(principal, actionKey, signature),
    ]);
    expect([one.status, two.status]).toContain('fulfilled');
    expect(await held()).toEqual(['long 1.5']);
    wire = 'open';
    clock += 40_000;
    const later = await door.submit(principal, actionKey, signature).catch(() => null);
    expect(later?.outcome.definite === true ? later.outcome.accepted : true).toBe(true);
    expect(await held()).toEqual(['long 1.5']);
    const { value: fills } = await practice.fills(account, new Date(0));
    expect(fills).toHaveLength(2);
  });
});

describe('taking an order back in a frozen account', () => {
  const waits = () => order({ type: 'limit', amount: a('1'), price: a('2500'), timeInForce: 'GTC' });
  const stops = () =>
    order({ side: 'sell', price: a('2600'), reduceOnly: true, trigger: { price: a('2800'), source: 'mark', role: 'stop_loss' } });
  const rests = async () => (await practice.openOrders(account)).value;
  const back = async (ids: readonly string[], more: object = {}) => {
    const orders = ids.map((venueClientOrderId) => ({ symbol: ETH, venueClientOrderId }));
    const actionKey = `cancel:${owner}:${(made += 1)}`;
    const asked = { owner, signer: byWallet, intent: { kind: 'cancel_orders', orders }, actionKey, ...more } as const;
    const { prepared } = await door.prepare(principal, asked);
    return { actionKey, prepared, send: async () => door.submit(principal, actionKey, await signed(prepared)) };
  };
  const named = async (role: string | null) =>
    (await rests()).flatMap((one) => ((one.trigger?.role ?? null) === role ? [one.venueClientOrderId!] : []));

  // Catches: an order that waits in a frozen account, fills, and couldn't be taken back by the one who froze it.
  it('the wallet takes it back itself, once, and what it signs is known as that', async () => {
    await press(waits());
    const ids = await named(null);
    restriction.selfFrozenUsers.add(USER);
    wallets.expired.add(`${USER}:${owner}`);
    const { prepared, send } = await back(ids);
    expect(signedTakeBack(prepared.typedData as TestVenueTypedData, owner)?.orders).toEqual([{ symbol: ETH, venueClientOrderId: ids[0] }]);
    wire = 'answer lost';
    sent = [];
    await Promise.allSettled([send(), send()]);
    expect([await rests(), await held()]).toEqual([[], ['long 2']]);
  });

  // Catches: whoever got in taking the stop off a trade in a frozen account, by saying yes to it.
  it('never takes the stop of an open trade, also when it is said, nor where nobody can say whether it is frozen', async () => {
    await press(stops());
    const ids = await named('stop_loss');
    expect(ids).toHaveLength(1);
    restriction.selfFrozenUsers.add(USER);
    const STAYS = { code: 'trade.venue_stop_left_open' };
    await expect(back(ids, { removesStop: true })).rejects.toMatchObject(STAYS);
    await expect(back(ids)).rejects.toMatchObject(STAYS);
    const read = vi.spyOn(restriction, 'read').mockRejectedValue(new Error('TEST: nobody can say'));
    await expect(back(ids, { removesStop: true })).rejects.toMatchObject(STAYS);
    read.mockRestore();
    expect(await rests()).toHaveLength(1);
    // Open again, their yes is enough as before.
    restriction.selfFrozenUsers.clear();
    await (await back(ids, { removesStop: true })).send();
    expect(await rests()).toEqual([]);
  });

  // Catches: a stop placed on the exchange's own page that goes without a word, because the list this cancel is held against doesn't have it yet.
  it('a stop that the quick list lacks stays too: in a frozen account, and for a key of a program', async () => {
    await press(stops());
    const ids = await named('stop_loss');
    const whole = practice.openOrders.bind(practice);
    vi.spyOn(practice, 'openOrders').mockImplementation(async (...of) => {
      const read = await whole(...of);
      return requestLane() === 'exit' ? { ...read, value: read.value.filter((one) => !one.trigger) } : read;
    });
    vi.spyOn(actions, 'placedOrder').mockResolvedValue(null);
    await expect(back(ids)).rejects.toMatchObject(STAYS);
    const program = { ...principal, kid: '33333333-3333-4333-8333-3333333c105f' };
    const orders = ids.map((venueClientOrderId) => ({ symbol: ETH, venueClientOrderId }));
    const byProgram = { owner, signer: byKey, intent: { kind: 'cancel_orders', orders }, actionKey: `cancel:${owner}:program` } as const;
    await expect(door.prepare(program, byProgram)).rejects.toMatchObject({ cause: { code: 'scope.interactive_only' } });
    restriction.selfFrozenUsers.add(USER);
    await expect(back(ids, { removesStop: true })).rejects.toMatchObject(STAYS);
  });

  const targets = () =>
    order({ side: 'sell', price: a('3200'), reduceOnly: true, trigger: { price: a('3400'), source: 'mark', role: 'take_profit' } });
  const EXITS = [
    ['stop', 'stop_loss', stops],
    ['target', 'take_profit', targets],
  ] as const;
  const STAYS = { code: 'trade.venue_stop_left_open' };
  const allowKey = async () => {
    const key = {
      kind: 'approve_agent',
      agentAddress: byKey.address,
      agentName: 'intafaced',
      validUntil: new Date(START + 3_600_000),
    } as const;
    const prepared = await practice.prepare(account, byWallet, key);
    expect(await practice.submit(prepared, await signed(prepared))).toMatchObject({ accepted: true });
  };

  // Catches: a yes from before the freeze that takes the stop or the target off after it, whoever signs.
  it.each(EXITS)('the %s stays when taking it off was made ready before the freeze', async (_, role, exit) => {
    await allowKey();
    await press(exit());
    const ids = await named(role);
    expect(ids).toHaveLength(1);
    const before = [await back(ids, { removesStop: true }), await back(ids, { removesStop: true, signer: byKey })];
    restriction.selfFrozenUsers.add(USER);
    sent = [];
    for (const one of before) {
      await expect(one.send()).rejects.toMatchObject(STAYS);
      // Not even kept as signed, so nothing is left that could go later.
      expect((await actions.find(USER, one.actionKey))?.signature).toBeNull();
    }
    for (const signer of [byWallet, byKey]) await expect(back(ids, { removesStop: true, signer })).rejects.toMatchObject(STAYS);
    const more = { intent: { kind: 'cancel_order', symbol: ETH, clientOrderKey: (await actions.placedOrder(USER, ids[0]!))!.businessKey } };
    await expect(back(ids, { removesStop: true, ...more })).rejects.toMatchObject(STAYS);
    expect([sent, await named(role)]).toEqual([[], ids]);
  });

  // Catches: a freeze that comes between the signature and the exchange, or an answer that got lost before it, and the stop goes after all.
  it('the stop stays when the freeze comes after the signature, and one that may have gone isn’t sent again', async () => {
    await press(stops());
    const ids = await named('stop_loss');
    const [first, second] = [await back(ids, { removesStop: true }), await back(ids, { removesStop: true })];
    sent = [];
    const signs = actions.signOnce.bind(actions);
    vi.spyOn(actions, 'signOnce').mockImplementationOnce(async (...of) => {
      const stored = await signs(...of);
      restriction.selfFrozenUsers.add(USER);
      return stored;
    });
    await expect(first.send()).rejects.toMatchObject(STAYS);
    expect([sent, await named('stop_loss')]).toEqual([[], ids]);

    restriction.selfFrozenUsers.clear();
    lose = true;
    expect((await second.send()).outcome.definite).toBe(false);
    lose = false;
    restriction.selfFrozenUsers.add(USER);
    clock += 40_000;
    expect((await second.send()).outcome).toMatchObject({ definite: false });
    expect([sent, await named('stop_loss')]).toEqual([[], ids]);
  });

  // Catches: a freeze that keeps the exits of a trade that is over, or one where nobody can say, that keeps a key from its work.
  it('what is left of a closed trade goes, and a key works on while nobody can say whether it is frozen', async () => {
    await allowKey();
    await press(stops());
    const ids = await named('stop_loss');
    await press(waits());
    restriction.down = true;
    expect((await (await back(await named(null), { signer: byKey })).send()).outcome).toMatchObject({ accepted: true });
    expect(await named(null)).toEqual([]);
    expect(await named('stop_loss')).toEqual(ids);
    restriction.down = false;
    restriction.selfFrozenUsers.add(USER);
    await press(close('2'));
    if ((await rests()).length > 0) await (await back(await named('stop_loss'))).send();
    expect([await rests(), await held()]).toEqual([[], []]);
  });

  // Catches: a stop or a target that a key takes off, or a yes from before that is sent once more, while nobody can say whether it is frozen.
  it.each(EXITS)('the %s stays while nobody can say whether it is frozen, whoever signs', async (_, role, exit) => {
    await allowKey();
    await press(exit());
    const ids = await named(role);
    const first = await back(ids, { removesStop: true, signer: byKey });
    const maybe = await back(ids, { removesStop: true, signer: byKey });
    lose = true;
    expect((await maybe.send()).outcome.definite).toBe(false);
    lose = false;
    restriction.down = true;
    sent = [];
    clock += 40_000;
    await expect(first.send()).rejects.toMatchObject(STAYS);
    expect((await maybe.send()).outcome).toMatchObject({ definite: false });
    for (const signer of [byWallet, byKey]) await expect(back(ids, { removesStop: true, signer })).rejects.toMatchObject(STAYS);
    expect([sent, await named(role)]).toEqual([[], ids]);
  });

  // Catches: an order that opens something, or a yes to a new key, whose first answer was lost and that is sent once more after the freeze.
  it('what may have gone before the freeze isn’t sent again, and what was only made ready is refused', async () => {
    const more = order({ amount: a('5') });
    const asked = { owner, signer: byWallet, intent: more } as const;
    const opens = await door.prepare(principal, asked);
    const gives = {
      owner,
      signer: byWallet,
      actionKey: `allow:${owner}:while-frozen`,
      intent: { kind: 'approve_agent', agentAddress: byKey.address, agentName: 'intafaced', validUntil: new Date(START + 3_600_000) },
    } as const;
    const key = await door.prepare(principal, gives);
    const off = [() => void restriction.selfFrozenUsers.add(USER), () => void (restriction.down = true)];
    const open = () => {
      restriction.down = false;
      restriction.selfFrozenUsers.clear();
    };
    for (const freeze of off) {
      freeze();
      const no = restriction.down ? { code: 'trade.account_restriction_unavailable' } : FROZEN;
      for (const ready of [asked, gives]) await expect(door.prepare(principal, ready)).rejects.toMatchObject(no);
    }
    open();
    lose = true;
    for (const one of [opens, key])
      expect((await door.submit(principal, one.actionKey, await signed(one.prepared))).outcome.definite).toBe(false);
    lose = false;
    for (const freeze of off) {
      freeze();
      clock += 40_000;
      for (const one of [opens, key])
        expect((await door.submit(principal, one.actionKey, await signed(one.prepared))).outcome).toMatchObject({ definite: false });
    }
    expect([sent, await held()]).toEqual([[], ['long 2']]);
    // Open again, the same bytes go, once.
    open();
    clock += 40_000;
    expect((await door.submit(principal, opens.actionKey, await signed(opens.prepared))).outcome).toMatchObject({ accepted: true });
    expect(await held()).toEqual(['long 7']);
  });

  // Catches: a stop pulled far away, or every order taken back by a clock, in an account that is frozen or where nobody can say.
  it('no stop moves and no clock starts that takes everything back, and one that runs can be ended', async () => {
    await press(stops());
    const [id] = await named('stop_loss');
    const act = async (intent: object) => {
      const actionKey = `act:${owner}:${(made += 1)}`;
      const { prepared } = await door.prepare(principal, { owner, signer: byWallet, intent: intent as VenueIntent, actionKey });
      return (await door.submit(principal, actionKey, await signed(prepared))).outcome;
    };
    const moves = { kind: 'move_trigger', symbol: ETH, venueClientOrderId: id, triggerPrice: a('1500'), price: a('1400') };
    const clocks = { kind: 'schedule_cancel', timeoutSec: 60, time: null };
    const before = await rests();
    for (const off of [
      () => restriction.selfFrozenUsers.add(USER),
      () => {
        restriction.selfFrozenUsers.clear();
        restriction.down = true;
      },
    ]) {
      off();
      const no = { code: restriction.down ? 'trade.account_restriction_unavailable' : 'trade.account_frozen_self' };
      for (const intent of [moves, clocks]) await expect(act(intent)).rejects.toMatchObject(no);
      expect(heldInFreeze({ ...clocks, timeoutSec: 0 } as VenueIntent)).toBeNull();
    }
    expect(await rests()).toEqual(before);
    restriction.down = false;
    expect(await act({ ...moves, triggerPrice: a('2850'), price: a('2700') })).toMatchObject({ accepted: true });
  });
});

describe('while new orders are stopped for everybody', () => {
  const NO = { code: 'trade.new_orders_stopped' };
  const act = async (intent: VenueIntent, between = () => {}) => {
    const named = intent.kind === 'move_trigger' ? { actionKey: `move:${owner}:${(made += 1)}` } : {};
    const { actionKey, prepared } = await door.prepare(principal, { owner, signer: byWallet, intent, ...named });
    between();
    return (await door.submit(principal, actionKey, await signed(prepared))).outcome;
  };
  // Catches: a loan, or an entry brought right under the price, that goes through the door kept open for closing, also when it was ready before.
  it('no loan is given and no entry comes closer, while a stop is moved, a debt paid and a trade closed', async () => {
    const none = { dayOpen: null, funding: null, openInterest: null, dayBaseVolume: null, dayVolume: null };
    practice.onBook({ coin: 'BTC', timeMs: clock, bids: [{ px: '60000', sz: '100' }], asks: [{ px: '60010', sz: '100' }] });
    practice.onPrices({ coin: 'BTC', mark: '60000', oracle: '60000', ...none });
    practice.onLoanRate('0.05');
    await press(order({ symbol: COIN, amount: a('0.05'), price: a('60020'), type: 'limit', timeInForce: 'GTC' }));
    const trigger = (price: string) => ({ trigger: { price: a(price), source: 'mark', role: 'stop_loss' } }) as const;
    await press(order({ amount: a('1'), price: a('3600'), ...trigger('3500') }));
    await press(close('2', { price: a('2600'), ...trigger('2800') }));
    const waiting = async (reduceOnly: boolean) =>
      (await practice.openOrders(account)).value.find((one) => one.trigger && one.reduceOnly === reduceOnly)!;
    const moves = async (reduceOnly: boolean, to: string) =>
      ({
        kind: 'move_trigger',
        symbol: ETH,
        venueClientOrderId: (await waiting(reduceOnly)).venueClientOrderId!,
        triggerPrice: a(to),
        price: a(reduceOnly ? '2600' : '3600'),
      }) as const;
    const loan = () =>
      ({
        kind: 'borrow',
        asset: 'USDC',
        amount: a('300'),
        behind: { asset: 'BTC', amount: a('0.03') },
        moveKey: `loan:${(made += 1)}`,
      }) as const;
    expect(await act(loan())).toMatchObject({ accepted: true });
    sent = [];

    const stops = () => void (stopped = true);
    await expect(act(loan(), stops)).rejects.toMatchObject(NO);
    stopped = false;
    await expect(act(await moves(false, '3001'), stops)).rejects.toMatchObject(NO);
    await expect(act(loan())).rejects.toMatchObject(NO);
    await expect(act(await moves(false, '3002'))).rejects.toMatchObject(NO);
    await expect(
      act({ kind: 'vault_transfer', vault: BUILDER, direction: 'deposit', asset: 'USDC', amount: a('10'), moveKey: 'vault:stopped' }),
    ).rejects.toMatchObject(NO);
    expect([sent, formatAmount((await waiting(false)).trigger!.price)]).toEqual([[], '3500']);

    expect(await act(await moves(true, '2900'))).toMatchObject({ accepted: true });
    expect(await act({ kind: 'repay', asset: 'USDC', amount: a('300'), moveKey: `repay:${(made += 1)}` })).toMatchObject({
      accepted: true,
    });
    expect((await press(close('2'))).outcome).toMatchObject({ accepted: true });
    expect(await held()).toEqual([]);
  });
});

describe('a proof of the wallet that has run out', () => {
  beforeEach(() => {
    wallets.expired.add(`${USER}:${owner}`);
    restriction.selfFrozenUsers.add(USER);
  });
  // Catches: a trade that can't be closed a day after the wallet was connected, because a frozen account gives no new proof.
  it('doesn’t stop a close that the wallet signs itself', async () => {
    expect((await press(close('2'))).outcome).toMatchObject({ accepted: true });
    expect(await held()).toEqual([]);
  });
  // Catches: somebody in a frozen account who sees what they owe and can't pay it back, while it costs more every hour.
  it('doesn’t stop a loan from being paid back, made ready or sent, and gives no new one', async () => {
    wallets.connect(USER, owner);
    restriction.selfFrozenUsers.clear();
    const none = { dayOpen: null, funding: null, openInterest: null, dayBaseVolume: null, dayVolume: null };
    practice.onBook({ coin: 'BTC', timeMs: clock, bids: [{ px: '60000', sz: '100' }], asks: [{ px: '60010', sz: '100' }] });
    practice.onPrices({ coin: 'BTC', mark: '60000', oracle: '60000', ...none });
    practice.onLoanRate('0.05');
    const coins = order({ symbol: COIN, amount: a('0.05'), price: a('60020'), type: 'limit', timeInForce: 'GTC' });
    expect((await press(coins)).outcome).toMatchObject({ accepted: true });
    const act = async (intent: VenueIntent, signer: typeof byWallet | typeof byKey = byWallet, between = () => {}) => {
      const { actionKey, prepared } = await door.prepare(principal, { owner, signer, intent });
      between();
      return (await door.submit(principal, actionKey, await signed(prepared))).outcome;
    };
    const loan = (amount: string) =>
      ({
        kind: 'borrow',
        asset: 'USDC',
        amount: a(amount),
        behind: { asset: 'BTC', amount: a('0.03') },
        moveKey: `loan:${(made += 1)}`,
      }) as const;
    const pays = (amount: string) => ({ kind: 'repay', asset: 'USDC', amount: a(amount), moveKey: `repay:${(made += 1)}` }) as const;
    const owed = async () => (await practice.balances(account)).value.find(({ asset }) => asset === 'USDC')?.owed;
    expect(await act(loan('300'))).toMatchObject({ accepted: true });
    const runsOut = () => void wallets.expired.add(`${USER}:${owner}`);
    expect(await act(pays('100'), byWallet, runsOut)).toMatchObject({ accepted: true });
    restriction.selfFrozenUsers.add(USER);
    expect(await act(pays('50'))).toMatchObject({ accepted: true });
    expect(await owed()).toBe(a('150'));

    const no = (code: string) => ({ code });
    await expect(act(loan('10'))).rejects.toMatchObject(no('trade.wallet_connection_expired'));
    await expect(act(pays('10'), byKey)).rejects.toMatchObject({ refusal: no('agent_not_permitted') });
    wallets.disconnect(USER, owner);
    await expect(act(pays('10'))).rejects.toMatchObject(no('trade.wallet_connection_none'));
    wallets.connect(USER, owner);
    wallets.sanctioned.add(owner);
    await expect(act(pays('10'))).rejects.toMatchObject(no('trade.wallet_sanctioned'));
    wallets.sanctioned.clear();
    wallets.down = true;
    await expect(act(pays('10'))).rejects.toMatchObject(no('trade.wallet_connection_unavailable'));
    expect(await owed()).toBe(a('150'));
  });
  // Catches: the same way open for any other order, for a key, or for a wallet that this person never proved.
  it('stops everything else as before', async () => {
    const EXPIRED = { code: 'trade.wallet_connection_expired' };
    const nothing = async (intent: PlaceUserOrderIntent, signer: typeof byWallet | typeof byKey, no: object) => {
      await expect(press(intent, signer)).rejects.toMatchObject(no);
      expect(sent).toEqual([]);
    };
    await nothing(close('2'), byKey, EXPIRED);
    await nothing(close('2', { type: 'limit', price: a('3300'), timeInForce: 'GTC' }), byWallet, EXPIRED);
    await nothing(close('2', { trigger: { price: a('2950'), source: 'mark', role: 'stop_loss' } }), byWallet, EXPIRED);
    restriction.selfFrozenUsers.clear();
    await nothing(order({}), byWallet, EXPIRED);
    wallets.disconnect(USER, owner);
    await nothing(close('2'), byWallet, { code: 'trade.wallet_connection_none' });
    wallets.connect(USER, owner);
    wallets.sanctioned.add(owner);
    await nothing(close('2'), byWallet, { code: 'trade.wallet_sanctioned' });
    wallets.sanctioned.clear();
    wallets.down = true;
    await nothing(close('2'), byWallet, { code: 'trade.wallet_connection_unavailable' });
    expect(await held()).toEqual(['long 2']);
  });
});

describe('a program with a key, and the stop of an open trade', () => {
  const program = { ...principal, kid: 'TEST key of a program' } as Principal;
  const LOOSER = { code: 'FORBIDDEN', cause: { code: 'scope.interactive_only' } };
  const stop = (at: string, over: Partial<PlaceUserOrderIntent> = {}) => {
    const trigger = { price: a(at), source: 'mark', role: 'stop_loss' } as const;
    return order({ side: 'sell', price: (a(at) * 9n) / 10n, reduceOnly: true, trigger, ...over });
  };
  const rests = async () => (await practice.openOrders(account)).value.filter((one) => one.trigger?.role === 'stop_loss');
  const at = async () => (await rests()).map((one) => formatAmount(one.trigger!.price)).sort();
  /** Straight at the exchange, as on its own site. */
  const place = async (intent: PlaceUserOrderIntent) => {
    const before = new Set((await rests()).map((one) => one.venueClientOrderId));
    const prepared = await practice.prepare(account, byWallet, intent);
    expect(await practice.submit(prepared, await signed(prepared))).toMatchObject({ accepted: true });
    return (await rests()).find((one) => !before.has(one.venueClientOrderId))!.venueClientOrderId!;
  };
  const ready = async (who: Principal, intent: VenueIntent, more: object = {}) => {
    const { actionKey, prepared } = await door.prepare(who, { owner, signer: byWallet, intent, actionKey: `key:${(made += 1)}`, ...more });
    return async () => (await door.submit(who, actionKey, await signed(prepared))).outcome;
  };
  const move = (venueClientOrderId: string, to: string, price = (a(to) * 9n) / 10n): VenueIntent => ({
    kind: 'move_trigger',
    symbol: ETH,
    venueClientOrderId,
    triggerPrice: a(to),
    price,
  });
  const cancel = (...ids: string[]): VenueIntent => ({
    kind: 'cancel_orders',
    orders: ids.map((venueClientOrderId) => ({ symbol: ETH, venueClientOrderId })),
  });

  // Catches: a trade that stands without its stop, because a program's key moved it away, took it off, or put a far one in its place first.
  it('it never leaves less of it, however it asks', async () => {
    const mine = stop('2800');
    await press(mine);
    const { venueClientOrderId: id, venueOrderId: number } = (await rests())[0]!;
    const far = await place(stop('700'));
    const limit = await place(stop('2850', { type: 'limit', timeInForce: 'GTC', price: a('9000') }));
    const asked: [VenueIntent, object?][] = [
      [move(id!, '2799')],
      [move(id!, '1')],
      // Closer, and then it may trade at no price that is left.
      [move(id!, '2900', a('2900'))],
      [cancel(id!)],
      [cancel(id!), { removesStop: true }],
      [cancel(id!), { removesStop: true, replacedBy: far }],
      [cancel(id!), { replacedBy: limit }],
      [cancel(number!), { removesStop: true }],
      [{ kind: 'cancel_order', symbol: ETH, clientOrderKey: mine.clientOrderKey }, { removesStop: true }],
      [{ kind: 'schedule_cancel', timeoutSec: 60, time: null }],
    ];
    for (const [intent, more] of asked) await expect(ready(program, intent, more), JSON.stringify(more)).rejects.toMatchObject(LOOSER);
    expect(await at()).toEqual(['2800', '2850', '700']);
    // The person may, as before.
    expect(await (await ready(principal, move(id!, '2700')))()).toMatchObject({ accepted: true });
    expect(await (await ready(principal, cancel(id!), { removesStop: true }))()).toMatchObject({ accepted: true });
    expect(await at()).toEqual(['2850', '700']);
  });

  it('it puts one closer, and takes back what a closer one does already, or what is left of a trade that is over', async () => {
    await press(stop('2800'));
    const id = (await rests())[0]!.venueClientOrderId!;
    expect(await (await ready(program, move(id, '2850')))()).toMatchObject({ accepted: true });
    const closer = await place(stop('2900'));
    expect(await (await ready(program, cancel(id)))()).toMatchObject({ accepted: true });
    expect(await at()).toEqual(['2900']);
    await place(stop('2700', { amount: a('1') }));
    await press(close('2'));
    for (const left of await rests()) await (await ready(program, cancel(left.venueClientOrderId!)))();
    expect([await rests(), closer === id]).toEqual([[], false]);
  });

  // Catches: a program that puts the timer off again and again, is told no once a stop stands, and so lets the timer go off and take that stop.
  it('a timer that ran before the stop was there can still be put off', async () => {
    const timer: VenueIntent = { kind: 'schedule_cancel', timeoutSec: 60, time: null };
    expect(await (await ready(program, timer))()).toMatchObject({ accepted: true });
    await place(stop('2800'));
    clock += 30_000;
    expect(await (await ready(program, timer))()).toMatchObject({ accepted: true });
    expect((await practice.scheduledCancel(account)).value.cancelsAt?.getTime()).toBe(clock + 60_000);
    // Its answer gets lost, and the exchange doesn't say either what runs, as one of ours doesn't.
    const unread = vi.spyOn(practice, 'scheduledCancel').mockRejectedValue(new Error('TEST: nobody can say'));
    wire = 'answer lost';
    clock += 20_000;
    expect(await (await ready(program, timer))()).toMatchObject({ definite: false });
    wire = 'open';
    await expect(ready(program, { ...timer, timeoutSec: 30 })).rejects.toMatchObject(LOOSER);
    clock += 20_000;
    expect(await (await ready(program, timer))()).toMatchObject({ accepted: true });
    // None runs any more, so this would be a new one.
    clock += 61_000;
    await expect(ready(program, timer)).rejects.toMatchObject(LOOSER);
    clock -= 61_000;
    unread.mockRestore();
    expect(await (await ready(program, { ...timer, timeoutSec: 0 }))()).toMatchObject({ accepted: true });
    await expect(ready(program, timer)).rejects.toMatchObject(LOOSER);
    expect(await at()).toEqual(['2800']);
  });

  // Catches: two that were each fine alone, or one from before the person put the stop closer, sent afterwards.
  it('what was fine when it was made ready is asked again when it goes', async () => {
    const id = await place(stop('2800'));
    const early = await ready(program, move(id, '2850'));
    expect(await (await ready(principal, move(id, '2900')))()).toMatchObject({ accepted: true });
    await expect(early()).rejects.toMatchObject(LOOSER);
    const twin = await place(stop('2900'));
    const both = await Promise.allSettled([ready(program, cancel(id)), ready(program, cancel(twin))]);
    expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(ready(program, cancel(id, twin))).rejects.toMatchObject(LOOSER);
    for (const one of both) if (one.status === 'fulfilled') expect(await one.value()).toMatchObject({ accepted: true });
    expect(await at()).toEqual(['2900']);
  });
});
