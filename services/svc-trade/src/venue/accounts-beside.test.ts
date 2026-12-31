import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount as a } from '@intafaced/ledger-client/money';
import {
  PRACTICE_VENUE_ID,
  withdrawalAssetOf,
  subAccountTransferAssetOf,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { PracticeStore, PracticeVenue } from '@intafaced/venue-practice';
import { InMemoryDailyLossLimitStore } from './daily-loss-limit-store.js';
import { PersonDayCounter } from './person-day.js';
import { DailyLossGuard } from './daily-loss-limit.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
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
function world(strategyRuns?: boolean, venueId = 'practice') {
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
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
    builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP'], venueId)),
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
  await expect(ask('17')).rejects.toMatchObject({ code: 'idempotency.conflict' });
  expect((await door.submit(person, second.actionKey, signature)).replayed).toBe(true);
  expect(sends).toHaveBeenCalledTimes(1);
  expect(venue.pendingWithdrawals()).toMatchObject([{ withdrawal: { amount: a('23.05') } }]);
});
