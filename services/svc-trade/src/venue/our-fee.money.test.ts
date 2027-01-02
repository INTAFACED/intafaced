/** What each kind of order carries of our fee, and what the practice exchange then really takes. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, VenueIntent } from '@intafaced/venue-contracts';
import { PracticeStore, PracticeVenue } from '@intafaced/venue-practice';
import type { TestVenueTypedData } from '@intafaced/venue-sim';
import { onlyWaits, ourRate } from './our-fee.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { parseBuilderFee, UserVenueDoor } from './user-venue-door.js';
import { MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

const a = parseAmount;
const START = Date.parse('2026-12-31T12:00:00.000Z');
const [FUTURE, COIN] = ['BTC-PERP', 'BTC-USDC'];
const USER = '11111111-1111-4111-8111-1111111110fe';
const BUILDER = '0x00000000000000000000000000000000000000b1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333330fe',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(START + 6_000_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet our fee')));
const owner = wallet.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const account = { venueId: 'practice', owner, subAccount: null };

// Figures of this test alone: three that can't be mistaken for one another.
const SET = { sale: '9', waiting: '1.2' };
let clock = START;
let made = 0;
let practice: PracticeVenue;
let listings: MemoryVenueListingStore;

const order = (over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: FUTURE,
  side: 'buy',
  type: 'limit',
  amount: a('0.01'),
  price: a('50001'),
  timeInForce: 'GTC',
  reduceOnly: false,
  builderFee: null,
  clientOrderKey: `order:${owner}:btc:${(made += 1)}`,
  ...over,
});
const waits = (price: string, over: Partial<PlaceUserOrderIntent> = {}) => order({ price: a(price), timeInForce: 'ALO', ...over });
const sale = (price: string, over: Partial<PlaceUserOrderIntent> = {}) => order({ symbol: COIN, side: 'sell', price: a(price), ...over });
const both = (orders: PlaceUserOrderIntent[]): VenueIntent => {
  const actionKey = `order:${owner}:both:${(made += 1)}`;
  return { kind: 'place_orders', actionKey, orders: orders.map((one, i) => ({ ...one, clientOrderKey: `${actionKey}:${i}` })) };
};
const doorWith = (other: Parameters<typeof parseBuilderFee>[2] = SET) =>
  new UserVenueDoor({
    connect: async () => practice,
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: { require: async () => ({ stepUpEventId: 'test', consumedAt: null, replayed: false }) },
    builder: parseBuilderFee(BUILDER, '3', other),
    slippageCapBps: null,
    closeSlippageBps: 1000,
    now: () => new Date(clock),
    listings: new StoreVenueRoutingGate(listings),
  });
const prepare = (door: UserVenueDoor, intent: VenueIntent) =>
  door.prepare(principal, {
    owner,
    signer,
    intent,
    ...(intent.kind === 'place_order' || intent.kind === 'place_orders'
      ? {}
      : { actionKey: `${intent.kind.replaceAll('_', '-')}:${owner}:${(made += 1)}` }),
  });
const press = async (door: UserVenueDoor, intent: VenueIntent): Promise<PreparedVenueAction> => {
  const { actionKey, prepared } = await prepare(door, intent);
  const signature = await wallet.signTypedData(prepared.typedData as TestVenueTypedData);
  const { outcome } = await door.submit(principal, actionKey, { digest: prepared.digest, signature, signedBy: owner });
  expect(outcome).toMatchObject({ accepted: true });
  return prepared;
};
const carried = async (door: UserVenueDoor, intent: VenueIntent) => {
  const { builderFee } = (await prepare(door, intent)).prepared;
  return builderFee && formatAmount(builderFee.feeBps);
};
const book = (bid: string, ask: string) => {
  clock += 1000;
  vi.setSystemTime(clock);
  practice.onBook({ coin: 'BTC', timeMs: clock, bids: [{ px: bid, sz: '50' }], asks: [{ px: ask, sz: '50' }] });
  practice.onPrices({
    coin: 'BTC',
    mark: bid,
    oracle: bid,
    dayOpen: '50000',
    funding: null,
    openInterest: null,
    dayBaseVolume: null,
    dayVolume: null,
  });
};
/** What the exchange took of the newest fill: its own fee, and ours. */
const taken = async () => {
  const { value } = await practice.fills(account, new Date(0));
  const last = [...value].sort((x, y) => x.filledAt.getTime() - y.filledAt.getTime()).at(-1)!;
  return [last.symbol, last.side, formatAmount(last.amount), formatAmount(last.price), formatAmount(last.builderFee)];
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  clock = START;
  practice = new PracticeVenue({
    id: 'practice',
    displayName: 'Practice',
    appEnv: 'test',
    chainId: 421_614,
    deposit: null,
    clock: () => new Date(clock),
    store: new PracticeStore(':memory:'),
    markets: [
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
  listings = new MemoryVenueListingStore();
  for (const symbol of [FUTURE, COIN])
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
  book('50000', '50001');
});
afterEach(() => {
  vi.useRealTimers();
});

// Catches: a coin sold at the fee of a trade, a waiting order charged as one that fills at once, or a review that names another fee than the exchange takes.
it('takes of each kind of trade exactly what was said before it', async () => {
  const door = doorWith();
  await press(door, { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('9') });
  const does = async (intent: PlaceUserOrderIntent, then?: () => void) => {
    const { value } = await door.preview(principal, owner, intent);
    await press(door, intent);
    then?.();
    return [value.builderFeeBps && formatAmount(value.builderFeeBps), ...(await taken())];
  };
  expect(await does(order())).toEqual(['3', FUTURE, 'buy', '0.01', '50001', '0.150003']);
  // It waits at its price, and fills when the market comes through it.
  expect(await does(waits('49000'), () => book('48989', '48990'))).toEqual(['1.2', FUTURE, 'buy', '0.01', '49000', '0.0588']);
  // So does this one, but nobody could know that it would when it was signed.
  expect(await does(order({ price: a('48000') }), () => book('47989', '47990'))).toEqual(['3', FUTURE, 'buy', '0.01', '48000', '0.144']);
  expect(await does(order({ symbol: COIN, price: a('47990') }))).toEqual([null, COIN, 'buy', '0.01', '47990', '0']);
  // The exchange counts a fee in millionths and drops what is left: 0.2159505.
  expect(await does(sale('47989', { amount: a('0.005') }))).toEqual(['9', COIN, 'sell', '0.005', '47989', '0.21595']);
});

// Catches: the lower fee on an order that may fill at once, because one that waits was signed with it, or on a coin.
it('takes less only from what can do nothing but wait', async () => {
  // Each with a door of its own: none of them is sent, and a second order waits until the first has its answer.
  await press(doorWith(), { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('9') });
  expect(await carried(doorWith(), waits('40000'))).toBe('1.2');
  expect(await carried(doorWith(), order({ price: a('40000') }))).toBe('3');
  expect(await carried(doorWith(), order({ timeInForce: 'IOC' }))).toBe('3');
  expect(await carried(doorWith(), both([waits('40000'), waits('40001')]))).toBe('1.2');
  expect(await carried(doorWith(), both([waits('40000'), order({ price: a('40001') })]))).toBe('3');
});

it('sells no coin while that fee isn’t set, and takes the same of every trade without a lower one', async () => {
  const door = doorWith({});
  await press(door, { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('3') });
  await press(door, order({ symbol: COIN }));
  await expect(carried(door, sale('60000'))).rejects.toMatchObject({ refusal: { code: 'builder_fee_not_published' } });
  expect(await carried(door, waits('40000'))).toBe('3');
  expect(await door.status()).toMatchObject({ builder: { feeBps: '3', saleFeeBps: null, waitingFeeBps: '3', mostFeeBps: '3' } });
});

it('says all of them, and the most, which somebody agrees to once', async () => {
  expect(await doorWith().status()).toMatchObject({
    builder: { address: BUILDER, feeBps: '3', saleFeeBps: '9', waitingFeeBps: '1.2', mostFeeBps: '9' },
  });
});

it('a version of the fee stands over the settings, and the lower one still holds for what only waits', () => {
  const rates = { feeBps: a('3'), saleFeeBps: a('9'), waitingFeeBps: a('1.2') };
  expect(ourRate(rates, { kind: 'perpetual', waits: false, set: a('2') })).toBe(a('2'));
  expect(ourRate(rates, { kind: 'perpetual', waits: true, set: a('2') })).toBe(a('1.2'));
  expect(ourRate(rates, { kind: 'perpetual', waits: true, set: a('1') })).toBe(a('1'));
  expect(ourRate(rates, { kind: 'spot', waits: true, set: a('7') })).toBe(a('7'));
  expect(onlyWaits(order({ timeInForce: 'ALO', trigger: { role: 'stop_loss', price: a('1') } as never }))).toBe(false);
});

it('starts with no lower fee that is above the ordinary one, and with none that isn’t a number', () => {
  expect(() => parseBuilderFee(BUILDER, '3', { waiting: '3.1' })).toThrow(/not above/);
  expect(() => parseBuilderFee(BUILDER, '3', { sale: 'ten' })).toThrow(/TRADE_USER_VENUE_SALE_FEE_BPS/);
  expect(() => parseBuilderFee(BUILDER, '3', { sale: '-1' })).toThrow(/negative/);
});
