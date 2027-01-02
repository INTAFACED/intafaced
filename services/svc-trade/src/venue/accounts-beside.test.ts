import Fastify from 'fastify';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { formatAmount, parseAmount as a } from '@intafaced/ledger-client/money';
import {
  PRACTICE_VENUE_ID,
  VenueRefusalError,
  withdrawalAssetOf,
  subAccountTransferAssetOf,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { PracticeStore, PracticeVenue } from '@intafaced/venue-practice';
import { InMemoryDailyLossLimitStore } from './daily-loss-limit-store.js';
import { PersonDayCounter } from './person-day.js';
import { DailyLossGuard } from './daily-loss-limit.js';
import { registerInternalRealised } from './internal-realised.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { heldInFreeze, MemoryTradingRestrictionRead, movesMoneyAway, WHILE_FROZEN } from './trading-restriction.js';
import { UserVenueDoor, type UserVenueDoorDeps } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const USER = '11111111-1111-4111-8111-1111111be51d';
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet accounts beside')));
const owner = wallet.address.toLowerCase();
const person = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333be51d',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(NOW + 3_600_000),
} as Principal;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
const files: PracticeStore[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const file of files.splice(0)) file.close();
});

/** The practice exchange behind the door that every order of a person goes through. */
function world(
  strategyRuns?: boolean,
  venueId = 'practice',
  {
    tradingRestriction,
    store = new InMemoryPreparedActionStore(),
    lends = false,
  }: Partial<Pick<UserVenueDoorDeps, 'tradingRestriction' | 'store'>> & { readonly lends?: boolean } = {},
) {
  const file = new PracticeStore(':memory:');
  files.push(file);
  const now = () => new Date();
  const venue = new PracticeVenue({
    id: venueId,
    displayName: 'Practice',
    appEnv: 'test',
    chainId: 421_614,
    deposit:
      venueId === PRACTICE_VENUE_ID
        ? {
            chainId: 84532,
            asset: 'USDC',
            tokenDecimals: 6,
            token: `0x${'5d'.repeat(20)}`,
            address: `0x${'de'.repeat(20)}`,
            network: 'TEST chain',
          }
        : null,
    clock: now,
    store: file,
    markets: [
      { coin: 'BTC', dex: null, szDecimals: 5, maxLeverage: 40, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 40 }] },
    ],
    start: a('10000'),
    lends,
    addresses: null,
    history: {
      candles: async () => [],
      candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
      fundingHistory: async () => [],
      wideBook: async ({ coin }) => ({ coin, timeMs: Date.now(), bids: [], asks: [] }),
    },
  });
  const price = (px: number) => {
    venue.onBook({ coin: 'BTC', timeMs: Date.now(), bids: [{ px: String(px), sz: '100' }], asks: [{ px: String(px + 10), sz: '100' }] });
    const none = { dayOpen: null, funding: null, openInterest: null, dayBaseVolume: null, dayVolume: null };
    venue.onPrices({ coin: 'BTC', mark: String(px), oracle: String(px), ...none });
  };
  price(60_000);
  const limits = new InMemoryDailyLossLimitStore();
  const door = new UserVenueDoor({
    connect: async () => venue,
    appEnv: 'test',
    slippageCapBps: 50,
    closeSlippageBps: 1000,
    store,
    ...(tradingRestriction && { tradingRestriction }),
    stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
    builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP', ...(lends ? ['BTC-USDC'] : [])], venueId)),
    now,
    dailyLoss: new DailyLossGuard({ store: limits, now, days: strategyRuns ? new PersonDayCounter() : undefined }),
    ...(strategyRuns === undefined ? {} : { strategyRuns }),
  });
  const main = { venueId, owner, subAccount: null };
  let n = 0;
  const press = async (intent: VenueIntent, subAccount: string | null = null) => {
    const { actionKey, prepared } = await door.prepare(person, {
      owner,
      subAccount,
      signer: { role: 'owner', address: owner },
      intent,
      actionKey: 'subAccountKey' in intent || 'moveKey' in intent || 'clientOrderKey' in intent ? undefined : `test:press:${++n}`,
    });
    return (await door.submit(person, actionKey, await sign(prepared))).outcome;
  };
  const sign = async (prepared: PreparedVenueAction) => ({
    digest: prepared.digest,
    signature: await wallet.signTypedData(prepared.typedData as Parameters<typeof wallet.signTypedData>[0]),
    signedBy: owner,
  });
  const order = (side: 'buy' | 'sell', amount: string, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side,
    type: 'market',
    amount: a(amount),
    price: a(side === 'buy' ? '60200' : '55000'),
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: `test:order:${++n}`,
    builderFee: null,
    ...over,
  });
  const equity = async (subAccount: string | null = null) =>
    formatAmount((await venue.accountSummary({ ...main, subAccount })).value.equity);
  return { venue, door, limits, main, press, order, price, equity, sign };
}

const opening = (key = 'one'): VenueIntent => ({ kind: 'create_sub_account', name: key, subAccountKey: `own:sub-account:${key}` });
const move = (subAccount: string, amount: string, direction: 'into_sub_account' | 'out_of_sub_account', key: string): VenueIntent => ({
  kind: 'sub_account_transfer',
  subAccount,
  direction,
  asset: subAccountTransferAssetOf({}, 'USDC'),
  amount: a(amount),
  moveKey: `own:move:${key}`,
});

// Catches: a setting nobody made that lets a person, or a script with their sign-in, open the accounts strategies trade on.
it('gives nobody an account beside their own while strategies are off', async () => {
  for (const setting of [undefined, false]) {
    const w = world(setting);
    await w.press({ kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b1', maxFeeBps: a('1') });
    await expect(w.press(opening())).rejects.toMatchObject({ code: 'trade.strategy_runs_off' });
    await expect(w.press(move(`0x${'1'.repeat(40)}`, '100', 'into_sub_account', 'in'))).rejects.toMatchObject({
      code: 'trade.strategy_runs_off',
    });
    expect((await w.venue.subAccounts(w.main)).value).toEqual([]);
    expect(await w.equity()).toBe('10000');
  }
});

// Catches: a loan that the exchange knows and our own door doesn't let through, one that is lent twice when the same wish is pressed again, and one that
// is lent while it is switched off.
it('borrows on a coin and pays back through the door, each wish once', async () => {
  const w = world(false, 'practice', { lends: true });
  w.venue.onLoanRate('0.05');
  await w.press({ kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b1', maxFeeBps: a('1') });
  await w.press(w.order('buy', '0.05', { symbol: 'BTC-USDC', type: 'limit', timeInForce: 'GTC' }));
  const borrow: VenueIntent = {
    kind: 'borrow',
    asset: 'USDC',
    amount: a('300'),
    behind: { asset: 'BTC', amount: a('0.03') },
    moveKey: 'loan:one',
  };
  const repay: VenueIntent = { kind: 'repay', asset: 'USDC', amount: a('300'), moveKey: 'repay:one' };
  const owed = async () => (await w.venue.balances(w.main)).value.find(({ asset }) => asset === 'USDC')?.owed;
  for (let press = 0; press < 2; press += 1) expect(await w.press(borrow)).toMatchObject({ definite: true, accepted: true });
  expect(await owed()).toBe(a('300'));
  for (let press = 0; press < 2; press += 1) expect(await w.press(repay)).toMatchObject({ definite: true, accepted: true });
  expect(await owed()).toBe(0n);

  const off = world(false);
  await expect(off.press({ ...borrow })).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
});

// Catches: a switch that changes what a person meets who trades by hand: another price, another balance, or a daily limit that counts otherwise.
it('changes nothing for a person who trades by hand, whether strategies are on or off', async () => {
  const day = async (strategyRuns: boolean) => {
    const w = world(strategyRuns);
    const seen: unknown[] = [];
    /** Without the number that every new file of the exchange gives itself. */
    const trade = async (asked: PlaceUserOrderIntent) => {
      const outcome = await w.press(asked);
      if (!outcome.definite || !outcome.accepted) return outcome;
      const { filled, averagePrice, status } = outcome.order!;
      return { filled, averagePrice, status };
    };
    await w.press({ kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b1', maxFeeBps: a('1') });
    await w.limits.update({ userId: USER, venueId: 'practice', owner }, () => ({
      userId: USER,
      venueId: 'practice',
      owner,
      asset: 'USDC',
      createdAt: new Date(NOW),
      active: { limit: a('100'), mode: 'blocking' },
      pending: null,
      reachedAt: null,
      updatedAt: new Date(NOW),
    }));
    seen.push(await trade(w.order('buy', '0.1')), await w.equity());
    seen.push(await trade(w.order('sell', '0.05', { reduceOnly: true })), await w.equity());
    w.price(57_000);
    seen.push(await trade(w.order('buy', '0.01', { price: a('57200') })).catch((error: { code: string }) => error.code));
    seen.push(await trade(w.order('sell', '0.05', { reduceOnly: true })), await w.equity());
    seen.push((await w.venue.fills(w.main, new Date(0))).value.length, (await w.venue.openOrders(w.main)).value);
    const { value: runs } = await w.venue.practiceRuns(w.main);
    seen.push((await w.venue.addToRun(w.main, { turn: runs.turn, nth: 0, amount: a('5000') })).value.now, await w.equity());
    seen.push((await w.venue.startRun(w.main, { turn: runs.turn, start: a('25000') })).value, await w.equity());
    return seen;
  };
  const [off, on] = [await day(false), await day(true)];
  expect(off).toEqual(on);
  expect(off).toContain('trade.daily_loss_limit_reached');
  expect(off.at(-1)).toBe('25000');
});

it('requires a current trading limit both before signature and again before sending', async () => {
  const { venue, door, sign } = world(false, PRACTICE_VENUE_ID);
  const check = vi.spyOn(venue, 'practiceWithdrawal');
  const sends = vi.spyOn(venue, 'submit');
  const prepare = (n: number) =>
    door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      stepUpApprovalId: 'approval',
      intent: {
        kind: 'withdraw',
        destination: owner,
        asset: withdrawalAssetOf({}, 'USDC'),
        amount: a('51'),
        withdrawalKey: `venue-withdraw:${owner}:${n}`,
      },
    });
  const read = await venue.practiceWithdrawal({ venueId: PRACTICE_VENUE_ID, owner, subAccount: null }, a('51'));
  expect(read.value?.allowed).toBe(true);
  check.mockResolvedValueOnce({ ...read, value: null });
  await expect(prepare(1)).rejects.toThrow('not known');
  check.mockResolvedValueOnce({ ...read, asOf: new Date(NOW - 61_000) });
  await expect(prepare(2)).rejects.toThrow('not known');
  const { actionKey, prepared } = await prepare(3);
  check.mockResolvedValueOnce({ ...read, value: { allowed: false, most: a('17.25'), why: null } });
  await expect(door.submit(person, actionKey, await sign(prepared))).rejects.toThrow('17.25 USDC');
  expect(sends).not.toHaveBeenCalled();
  const next = await prepare(4);
  expect((await door.submit(person, next.actionKey, await sign(next.prepared))).outcome).toMatchObject({ accepted: true });
  expect(sends).toHaveBeenCalledTimes(1);
});

it('reviews a smaller payday from the same wallet only until a signature is stored', async () => {
  const { venue, door, sign } = world(false, PRACTICE_VENUE_ID);
  const sends = vi.spyOn(venue, 'submit');
  const key = 'pay-yourself:rule:11000000-0000-4000-8000-000000000000:1788787200000';
  const ask = (amount: string, destination = owner) =>
    door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      stepUpApprovalId: 'approval-' + amount,
      intent: { kind: 'withdraw', destination, asset: withdrawalAssetOf({}, 'USDC'), amount: a(amount), withdrawalKey: key },
    });
  const first = await ask('51');
  expect((await ask('51')).prepared.digest).toEqual(first.prepared.digest);
  await expect(ask('52')).rejects.toMatchObject({ code: 'idempotency.conflict' });
  await expect(ask('23.05', `0x${'aa'.repeat(20)}`)).rejects.toMatchObject({ code: 'idempotency.conflict' });
  const second = await ask('23.05');
  expect(second.prepared.digest).not.toEqual(first.prepared.digest);
  expect((await door.submit(person, key, await sign(first.prepared))).outcome).toMatchObject({ definite: true, accepted: false });
  await expect(door.submit(person, second.actionKey, await sign(first.prepared))).rejects.toThrow();
  expect(sends).not.toHaveBeenCalled();
  const signature = await sign(second.prepared);
  expect((await door.submit(person, second.actionKey, signature)).outcome).toMatchObject({ accepted: true });
  // The first device has only the weekly reference after it loses the reply.
  expect(await door.settleUnanswered(person, key)).toMatchObject({ state: 'accepted' });
  await expect(ask('17')).rejects.toMatchObject({ code: 'trade.venue_withdrawal_on_its_way' });
  expect((await door.submit(person, second.actionKey, signature)).replayed).toBe(true);
  expect(sends).toHaveBeenCalledTimes(1);
  expect(venue.pendingWithdrawals()).toMatchObject([{ withdrawal: { amount: a('23.05') } }]);
});

it('returns an empty net week to the bank only when the practice venue answers', async () => {
  const store = new InMemoryPreparedActionStore();
  const { venue } = world(false, PRACTICE_VENUE_ID, { store });
  const app = Fastify();
  retainRawBody(app);
  const secret = 'a secret of this test, long enough for it';
  registerInternalRealised(app, { realised: { store, venue: async () => venue, now: () => new Date(NOW) }, secret });
  const url =
    '/internal/venue/realised?' +
    new URLSearchParams({ userId: USER, asset: 'USDC', basis: 'net', since: new Date(NOW - 1000).toISOString() });
  const read = () =>
    app.inject({
      method: 'GET',
      url,
      headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-bank', secret, '') },
    });
  try {
    const empty = await read();
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toMatchObject({ basis: 'net', accounts: [], realised: '0', asOf: new Date(NOW).toISOString() });
    vi.spyOn(venue, 'markets').mockRejectedValueOnce(new Error('Unavailable'));
    expect((await read()).statusCode).toBe(503);
  } finally {
    await app.close();
  }
});

// Catches: somebody who trades here read as somebody who doesn't, and trades of long ago read as today's.
it('says how often somebody bought or sold in the time that is asked for', async () => {
  const store = new InMemoryPreparedActionStore(),
    w = world(false, PRACTICE_VENUE_ID, { store }),
    app = Fastify();
  retainRawBody(app);
  const secret = 'a secret of this test, long enough for it';
  registerInternalRealised(app, { realised: { store, venue: async () => w.venue, now: () => new Date(Date.now() + 1000) }, secret });
  const trades = async (since: number) => {
    const url = `/internal/venue/realised?${new URLSearchParams({ userId: USER, asset: 'USDC', since: new Date(since).toISOString() })}`,
      headers = { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-bank', secret, '') };
    return ((await app.inject({ method: 'GET', url, headers })).json() as { trades?: number }).trades;
  };
  try {
    await w.press({ kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b1', maxFeeBps: a('1') });
    expect(await trades(0)).toBe(0);
    await w.press(w.order('buy', '0.01'));
    expect(await trades(0)).toBe(1);
    expect(await trades(Date.now() + 500)).toBe(0);
  } finally {
    await app.close();
  }
});

describe('a weekly payment the exchange turned down after it was signed', () => {
  const key = 'pay-yourself:rule:11000000-0000-4000-8000-000000000000:1788787200000';
  const week = async () => {
    const store = new InMemoryPreparedActionStore();
    const w = world(false, PRACTICE_VENUE_ID, { store });
    const app = Fastify();
    retainRawBody(app);
    const secret = 'a secret of this test, long enough for it';
    registerInternalRealised(app, { realised: { store, venue: async () => w.venue, now: () => new Date(NOW) }, secret });
    const url = `/internal/venue/realised?userId=${encodeURIComponent(USER)}&payday=${encodeURIComponent(key)}`;
    const told = async () => {
      const headers = { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-bank', secret, '') };
      return (await app.inject({ method: 'GET', url, headers })).json() as { proof: { amount: string } | null; state: string };
    };
    const ask = (amount: string) =>
      w.door.prepare(person, {
        owner,
        signer: { role: 'owner', address: owner },
        stepUpApprovalId: `approval-${amount}`,
        intent: { kind: 'withdraw', destination: owner, asset: withdrawalAssetOf({}, 'USDC'), amount: a(amount), withdrawalKey: key },
      });
    const send = async ({ actionKey, prepared }: Awaited<ReturnType<typeof ask>>) =>
      w.door.submit(person, actionKey, await w.sign(prepared));
    const settle = () => {
      for (const { account, nonce } of w.venue.pendingWithdrawals())
        w.venue.settleWithdrawal(account, nonce, { outcome: 'done', txHash: `0x${'ab'.repeat(32)}` });
    };
    /** The money is needed in the very moment between our own look and the exchange's. */
    const turnedDown = async (amount: string) => {
      const ready = await ask(amount);
      vi.spyOn(w.venue, 'submit').mockImplementationOnce(async () => ({
        definite: true,
        accepted: false,
        asOf: new Date(NOW),
        refusal: { venueId: PRACTICE_VENUE_ID, code: 'insufficient_balance', detail: 'Up to 23.05 USDC can leave trading safely.' },
      }));
      expect((await send(ready)).outcome).toMatchObject({ definite: true, accepted: false });
      return ready;
    };
    return { ...w, store, ask, send, told, settle, turnedDown };
  };

  // Catches: a week that is shut for good because its first try was turned down, and one that pays twice because a smaller try followed.
  it('lets one smaller try follow, or the same once more, and only one of a week ever pays', async () => {
    const w = await week();
    expect(await w.told()).toEqual({ proof: null, state: 'none' });
    const first = await w.turnedDown('51');
    expect(await w.told()).toEqual({ proof: null, state: 'refused' });
    const again = await w.turnedDown('51');
    expect(again.actionKey).toBe(`${key}:retry:2`);
    const smaller = await w.ask('23.05');
    expect(smaller.actionKey).toBe(`${key}:retry:3`);
    expect(await w.told()).toEqual({ proof: null, state: 'unsent' });
    expect((await w.send(smaller)).outcome).toMatchObject({ accepted: true });
    expect(await w.told()).toEqual({ proof: null, state: 'on_its_way' });
    // The first two are over, whoever sends them again, and nothing follows one that may pay or has paid.
    for (const late of [first, again]) expect((await w.send(late)).outcome).toMatchObject({ accepted: false });
    await expect(w.ask('17')).rejects.toMatchObject({ code: 'trade.venue_withdrawal_on_its_way' });
    w.settle();
    expect(await w.told()).toMatchObject({ proof: { amount: '23.05' }, state: 'done' });
    await expect(w.ask('17')).rejects.toMatchObject({ code: 'trade.venue_withdrawal_already_paid' });
    expect(await w.equity()).toBe('9976.95');
  });

  // Catches: a second payment beside one whose answer was lost, also when the exchange says no to its second copy.
  it('lets nothing follow one that may have paid', async () => {
    const w = await week();
    const ready = await w.ask('51');
    const submits = w.venue.submit.bind(w.venue);
    const wire = vi.spyOn(w.venue, 'submit').mockImplementationOnce(async (...of) => {
      await submits(...of);
      return { definite: false, reason: 'timeout' };
    });
    await w.send(ready);
    expect(await w.told()).toEqual({ proof: null, state: 'on_its_way' });
    await expect(w.ask('23.05')).rejects.toMatchObject({ code: 'trade.venue_withdrawal_on_its_way' });
    const { turn } = (await w.venue.practiceRuns(w.main)).value;
    w.settle();
    await w.venue.startRun(w.main, { turn, start: a('25000') });
    wire.mockImplementationOnce(async () => ({
      definite: true,
      accepted: false,
      asOf: new Date(NOW),
      refusal: { venueId: PRACTICE_VENUE_ID, code: 'nonce_rejected', detail: 'signed too long ago' },
    }));
    await w.send(ready);
    await expect(w.ask('23.05')).rejects.toMatchObject({ code: 'trade.venue_withdrawal_already_paid' });
    expect(await w.told()).toMatchObject({ proof: { amount: '51' }, state: 'done' });
    expect(await w.equity()).toBe('25000');
  });

  /** Two copies went out: the first paid and its answer was lost, and the exchange says no to the second. */
  const paidTwice = async () => {
    const w = await week();
    const ready = await w.ask('51');
    const submits = w.venue.submit.bind(w.venue);
    const wire = vi.spyOn(w.venue, 'submit').mockImplementationOnce(async (...of) => {
      await submits(...of);
      return { definite: false, reason: 'timeout' };
    });
    await w.send(ready);
    const no = (code: 'insufficient_balance' | 'venue_rejected') =>
      wire.mockImplementationOnce(async () => ({
        definite: true,
        accepted: false,
        asOf: new Date(NOW),
        refusal: { venueId: PRACTICE_VENUE_ID, code, detail: 'Up to 0 USDC can leave trading safely.' },
      }));
    return { ...w, ready, no, wire };
  };
  const down = () =>
    Promise.reject(new VenueRefusalError({ venueId: PRACTICE_VENUE_ID, code: 'venue_down', detail: 'the exchange does not answer' }));

  // Catches: "Nothing left." for money that is on its way or has arrived, because the exchange turned a second copy of it down.
  it.each(['insufficient_balance', 'venue_rejected'] as const)(
    'calls one that paid gone, whatever is said of its second copy: %s',
    async (code) => {
      for (const arrived of [false, true]) {
        const w = await paidTwice();
        if (arrived) w.settle();
        w.no(code);
        expect((await w.send(w.ready)).outcome).toMatchObject({ definite: true, accepted: true });
        expect((await w.send(w.ready)).outcome).toMatchObject({ definite: true, accepted: true });
        expect(await w.door.settleUnanswered(person, key)).toEqual({ state: 'accepted', detail: null });
        expect(await w.told()).toMatchObject({ state: arrived ? 'done' : 'on_its_way' });
      }
    },
  );

  // Catches: a refusal that is told as the last word while the exchange can't be asked whether the first copy paid.
  it('says nothing of a refusal it can’t hold against the exchange’s book, and says it once it can', async () => {
    const w = await paidTwice();
    const book = vi.spyOn(w.venue, 'withdrawal').mockImplementation(down);
    w.no('insufficient_balance');
    expect((await w.send(w.ready)).outcome).toMatchObject({ definite: false });
    expect(await w.door.settleUnanswered(person, key)).toEqual({ state: 'waiting', detail: null });
    book.mockRestore();
    expect(await w.door.settleUnanswered(person, key)).toEqual({ state: 'accepted', detail: null });
  });

  // Catches: a refusal written down before the book was asked, which nothing ever puts right.
  it('puts a refusal right that was written down although the money had left', async () => {
    for (const look of ['settle', 'send'] as const) {
      const w = await paidTwice();
      const refusal = { venueId: PRACTICE_VENUE_ID, code: 'insufficient_balance', detail: 'Up to 0 USDC can leave.' } as const;
      await w.store.recordOutcome(USER, key, { definite: true, accepted: false, refusal, asOf: new Date(NOW) }, new Date(NOW));
      const book = vi.spyOn(w.venue, 'withdrawal').mockImplementation(down);
      if (look === 'settle') expect(await w.door.settleUnanswered(person, key)).toEqual({ state: 'waiting', detail: null });
      else expect((await w.send(w.ready)).outcome).toMatchObject({ definite: false });
      book.mockRestore();
      if (look === 'settle') expect(await w.door.settleUnanswered(person, key)).toEqual({ state: 'accepted', detail: null });
      else expect((await w.send(w.ready)).outcome).toMatchObject({ accepted: true });
      expect((await w.store.find(USER, key))?.lastOutcome).toMatchObject({ definite: true, accepted: true });
    }
  });

  // Catches: money the exchange gave back that is told as gone for good.
  it('says of one whose money came back that it did not leave, also when it was taken at first', async () => {
    for (const answer of ['lost', 'taken'] as const) {
      const w = await week();
      const ready = await w.ask('51');
      if (answer === 'lost') {
        const submits = w.venue.submit.bind(w.venue);
        vi.spyOn(w.venue, 'submit').mockImplementationOnce(async (...of) => {
          await submits(...of);
          return { definite: false, reason: 'timeout' };
        });
      }
      await w.send(ready);
      expect(await w.door.settleUnanswered(person, key)).toEqual({ state: 'accepted', detail: null });
      for (const { account, nonce } of w.venue.pendingWithdrawals()) w.venue.settleWithdrawal(account, nonce, { outcome: 'failed' });
      expect(await w.equity()).toBe('10000');
      const back = { state: 'refused', detail: 'the exchange did not pay it out and gave the money back' };
      expect(await w.door.settleUnanswered(person, key)).toEqual(back);
      expect((await w.send(ready)).outcome).toMatchObject({ definite: true, accepted: false });
      expect(await w.told()).toEqual({ proof: null, state: 'refused' });
      expect((await w.ask('23.05')).actionKey).toBe(`${key}:retry:2`);
    }
  });

  // Catches: a real refusal that is no longer believed, or told as still open.
  it('still says no when the exchange turned the only copy down', async () => {
    const w = await week();
    await w.turnedDown('51');
    expect(await w.door.settleUnanswered(person, key)).toEqual({
      state: 'refused',
      detail: 'Up to 23.05 USDC can leave trading safely.',
    });
  });

  // Catches: a second device that hears "used for a different action", and offers the same week's money once more.
  it('tells a second device that this week is on its way or paid, whichever amount it asks for', async () => {
    const w = await week();
    await w.send(await w.ask('51'));
    for (const amount of ['23.05', '60'])
      await expect(w.ask(amount)).rejects.toMatchObject({
        code: 'trade.venue_withdrawal_on_its_way',
        message: 'this week’s 51 USDC is already on its way, so nothing more was sent',
      });
    w.settle();
    for (const amount of ['23.05', '60'])
      await expect(w.ask(amount)).rejects.toMatchObject({
        code: 'trade.venue_withdrawal_already_paid',
        message: 'this week’s 51 USDC already left trading, so nothing more was sent',
      });
    expect(await w.ask('51')).toMatchObject({ reused: true, signed: true });
    expect(w.venue.pendingWithdrawals()).toEqual([]);
    expect(await w.equity()).toBe('9949');
  });
});

describe('while somebody has their account frozen', () => {
  const FROZEN = { code: 'trade.account_frozen_self', status: 423 };
  const UNREAD = { code: 'trade.account_restriction_unavailable', status: 503 };
  const isOff = { freeze: FROZEN, 'no answer': UNREAD };
  type Off = keyof typeof isOff;

  const frozenWorld = async () => {
    const [who, store] = [new MemoryTradingRestrictionRead(), new InMemoryPreparedActionStore()];
    const w = world(true, PRACTICE_VENUE_ID, { tradingRestriction: who, store });
    await w.press({ kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b1', maxFeeBps: a('1') });
    await w.press(opening());
    const sub = (await w.venue.subAccounts(w.main)).value[0]!.subAccount;
    await w.press(move(sub, '1000', 'into_sub_account', 'first'));
    let n = 0;
    const leaving = (destination: string): VenueIntent => ({
      kind: 'withdraw',
      asset: withdrawalAssetOf(w.venue.venue, 'USDC'),
      amount: a('100'),
      destination,
      withdrawalKey: `withdraw:test:${++n}`,
    });
    const WAYS = {
      'to their own address': () => leaving(owner),
      'to another address': () => leaving(`0x${'c0'.repeat(20)}`),
      'to an account beside': () => move(sub, '100', 'into_sub_account', `in-${++n}`),
      'home from an account beside': () => move(sub, '100', 'out_of_sub_account', `out-${++n}`),
    } as const;
    return {
      ...w,
      store,
      ways: WAYS,
      set: (off: Off | null) => {
        who.down = off === 'no answer';
        who.selfFrozenUsers.clear();
        if (off === 'freeze') who.selfFrozenUsers.add(USER);
      },
      ready: (intent: VenueIntent, actionKey?: string) =>
        w.door.prepare(person, { owner, signer: { role: 'owner', address: owner }, intent, actionKey }),
      money: async () => [await w.equity(), await w.equity(sub)],
    };
  };
  const EVERY = (['to their own address', 'to another address', 'to an account beside', 'home from an account beside'] as const).flatMap(
    (way) => (['freeze', 'no answer'] as const).map((off) => ({ way, off })),
  );

  // Catches: money that goes although its person has frozen everything, whenever the freeze came and wherever the money would go.
  it.each(EVERY)('no money goes $way after a $off, and it goes again afterwards', async ({ way, off }) => {
    const w = await frozenWorld();
    const refused = isOff[off];
    const before = await w.money();
    const early = await w.ready(w.ways[way]());
    const late = await w.ready(w.ways[way]());

    // Before it is asked for.
    w.set(off);
    const asked = w.ways[way]();
    await expect(w.press(asked)).rejects.toMatchObject(refused);
    expect(await w.store.find(USER, 'withdrawalKey' in asked ? asked.withdrawalKey : 'moveKey' in asked ? asked.moveKey : '')).toBeNull();
    // Between the question and their signature, also when it is asked for once more.
    await expect(w.door.submit(person, early.actionKey, await w.sign(early.prepared))).rejects.toMatchObject(refused);
    await expect(w.ready(early.prepared.intent)).rejects.toMatchObject(refused);
    // In the moment between their signature and the exchange.
    w.set(null);
    const signs = w.store.signOnce.bind(w.store);
    const once = vi.spyOn(w.store, 'signOnce').mockImplementationOnce(async (...of) => {
      const stored = await signs(...of);
      w.set(off);
      return stored;
    });
    await expect(w.door.submit(person, late.actionKey, await w.sign(late.prepared))).rejects.toMatchObject(refused);
    expect(once).toHaveBeenCalledOnce();
    expect(await w.money()).toEqual(before);
    // What was refused stays refused, also once it is open again.
    w.set(null);
    expect((await w.door.submit(person, late.actionKey, await w.sign(late.prepared))).outcome).toMatchObject({
      definite: true,
      accepted: false,
    });
    expect(await w.money()).toEqual(before);
    expect(await w.press(w.ways[way]())).toMatchObject({ definite: true, accepted: true });
    expect(await w.money()).not.toEqual(before);
  });

  // Catches: a move that may have gone through before the freeze, told as refused or sent a second time while it is frozen.
  it('neither sends again nor calls refused what left before the freeze and had no answer', async () => {
    const w = await frozenWorld();
    const { actionKey, prepared } = await w.ready(w.ways['to another address']());
    const signature = await w.sign(prepared);
    const submits = w.venue.submit.bind(w.venue);
    const wire = vi.spyOn(w.venue, 'submit').mockImplementationOnce(async (...of) => {
      await submits(...of);
      return { definite: false, reason: 'timeout' };
    });
    expect((await w.door.submit(person, actionKey, signature)).outcome).toEqual({ definite: false, reason: 'timeout' });
    const [after, sent] = [await w.money(), wire.mock.calls.length];
    w.set('freeze');
    expect((await w.door.submit(person, actionKey, signature)).outcome.definite).toBe(false);
    expect([await w.money(), wire.mock.calls.length]).toEqual([after, sent]);
  });

  // Catches: a kind of action that moves money away and that nobody thought of when the freeze was written.
  it('knows of every kind that moves money to another account', () => {
    const kinds = Object.keys(WHILE_FROZEN) as VenueIntent['kind'][];
    expect(kinds.filter((kind) => movesMoneyAway({ kind })).toSorted()).toEqual([
      'borrow',
      'move_position',
      'staking_delegate',
      'staking_transfer',
      'sub_account_transfer',
      'usd_send',
      'vault_transfer',
      'withdraw',
    ]);
  });

  // Catches: an order that was resting before the freeze, brought to the market or made riskier by whoever is in there.
  it('changes nothing that could open a trade or weaken one, its stop included, and still puts money behind a trade', async () => {
    const w = await frozenWorld();
    const idOf = (key: string) => venueClientOrderId(PRACTICE_VENUE_ID, key);
    const entry = (over: object) => w.order('buy', '0.01', { type: 'limit', timeInForce: 'GTC', price: a('50000'), ...over });
    await w.press({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' });
    await w.press(w.order('buy', '0.01'));
    const stop = { trigger: { price: a('55000'), source: 'mark', role: 'stop_loss' }, price: a('52250') } as const;
    await w.press(w.order('sell', '0.01', { ...stop, reduceOnly: true, clientOrderKey: 'test:stop' }));
    await w.press(entry({ clientOrderKey: 'test:rests' }));
    const waits = { trigger: { price: a('65000'), source: 'mark', role: 'stop_loss' }, price: a('65500') } as const;
    await w.press(entry({ ...waits, clientOrderKey: 'test:waits' }));
    let n = 0;
    const moves = (key: string, trigger: string, price: string): VenueIntent => ({
      kind: 'move_trigger',
      symbol: 'BTC-PERP',
      venueClientOrderId: idOf(key),
      triggerPrice: a(trigger),
      price: a(price),
    });
    const margin = (direction: 'add' | 'remove', amount: string): VenueIntent => ({
      kind: 'update_isolated_margin',
      symbol: 'BTC-PERP',
      direction,
      amount: a(amount),
      changeKey: `margin:${++n}`,
    });
    const act = async (intent: VenueIntent) => {
      const signer = { role: 'owner', address: owner } as const;
      const { actionKey, prepared } = await w.door.prepare(person, { owner, signer, intent, actionKey: `test:${++n}` });
      return (await w.door.submit(person, actionKey, await w.sign(prepared))).outcome;
    };
    await act(margin('add', '20'));
    const HELD: Record<string, () => VenueIntent> = {
      'its trigger': () => moves('test:waits', '60100', '60600'),
      'its stop': () => moves('test:stop', '56000', '53000'),
      'its price': () => ({
        kind: 'replace_order',
        symbol: 'BTC-PERP',
        venueClientOrderId: idOf('test:rests'),
        order: entry({ price: a('59999'), clientOrderKey: `test:again:${++n}` }) as PlaceUserOrderIntent,
      }),
      'its leverage': () => ({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'isolated' }),
      'the money behind it': () => margin('remove', '5'),
    };
    const stands = async () => [(await w.venue.openOrders(w.main)).value, (await w.venue.positions(w.main)).value.map((p) => p.margin)];
    const before = await stands();
    for (const [what, intent] of Object.entries(HELD))
      for (const off of ['freeze', 'no answer'] as const) {
        w.set(off);
        await expect(act(intent()), `${what}, ${off}`).rejects.toMatchObject(isOff[off]);
      }
    // It was made ready before the freeze, and is signed after it.
    w.set(null);
    const ready = await w.ready(HELD['its trigger']!(), 'test:ready');
    w.set('freeze');
    await expect(w.door.submit(person, ready.actionKey, await w.sign(ready.prepared))).rejects.toMatchObject(FROZEN);
    expect(await stands()).toEqual(before);
    // Whoever is in there can't change a price in place either, frozen or not.
    const amended = (amount: string, price: string): VenueIntent => ({
      kind: 'amend_order',
      symbol: 'BTC-PERP',
      venueClientOrderId: idOf('test:rests'),
      amount: a(amount),
      price: a(price),
    });
    await expect(act(amended('0.01', '59999'))).rejects.toMatchObject({ code: 'trade.venue_order_price_change' });

    for (const off of ['freeze', 'no answer'] as const) {
      w.set(off);
      expect(await act(margin('add', '1')), off).toMatchObject({ accepted: true });
    }
    // The freeze lets a smaller size through. This exchange only takes it as a replacement.
    await expect(act(amended('0.005', '50000'))).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
    w.set(null);
    for (const [what, intent] of Object.entries(HELD)) expect(await act(intent()), what).toMatchObject({ accepted: true });
  });

  // Catches: a way to take money from behind a trade, or another mode of the account, that the freeze forgets.
  it('knows which terms wait, and which way money may go', () => {
    const [symbol, asset, amount, changeKey, moveKey] = ['BTC-PERP', 'USDC', a('1'), 'test:1', 'test:1'];
    const waits: readonly VenueIntent[] = [
      { kind: 'update_leverage', symbol, leverageBps: 10_000, marginMode: 'cross' },
      { kind: 'set_account_mode', mode: 'unified', changeKey },
      { kind: 'set_position_mode', symbol, mode: 'one_way', changeKey },
      { kind: 'update_isolated_margin', symbol, direction: 'remove', amount, changeKey },
      { kind: 'market_margin_transfer', symbol, direction: 'out_of_market', asset, amount, moveKey },
      { kind: 'spot_perps_transfer', direction: 'perps_to_spot', asset, amount, moveKey },
      { kind: 'move_trigger', symbol, venueClientOrderId: '0x1', triggerPrice: amount, price: amount },
      { kind: 'schedule_cancel', timeoutSec: 60, time: null },
      { kind: 'schedule_cancel', timeoutSec: 0, time: '2026-12-31T12:00:00.000Z' },
      { kind: 'create_sub_account', name: 'TEST', subAccountKey: 'test:1' },
      { kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b3', maxFeeBps: amount },
    ];
    expect(waits.map(heldInFreeze)).toEqual(waits.map(() => 'terms'));
    const goesOn: readonly VenueIntent[] = [
      { kind: 'update_isolated_margin', symbol, direction: 'add', amount, changeKey },
      { kind: 'market_margin_transfer', symbol, direction: 'into_market', asset, amount, moveKey },
      { kind: 'spot_perps_transfer', direction: 'spot_to_perps', asset, amount, moveKey },
      { kind: 'schedule_cancel', timeoutSec: 0, time: null },
    ];
    expect(goesOn.map(heldInFreeze)).toEqual(goesOn.map(() => null));
  });

  // Catches: a freeze that also shuts what makes somebody safer.
  it('still takes orders back and closes what is open', async () => {
    const w = await frozenWorld();
    await w.press(w.order('buy', '0.01'));
    await w.press(w.order('buy', '0.01', { type: 'limit', timeInForce: 'GTC', price: a('50000'), clientOrderKey: 'test:rests' }));
    w.set('freeze');
    await expect(w.press(w.order('buy', '0.01'))).rejects.toMatchObject(FROZEN);
    expect(await w.press({ kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: 'test:rests' })).toMatchObject({ accepted: true });
    expect(await w.press(w.order('sell', '0.01', { reduceOnly: true }))).toMatchObject({ accepted: true });
    expect((await w.venue.positions(w.main)).value.filter(({ size }) => size > 0n)).toEqual([]);
  });
});
