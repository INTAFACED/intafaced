import { it, expect } from 'vitest';
import { parseAmount as amount, ZERO } from '@intafaced/ledger-client/money';
import { bookedNet } from '@intafaced/venue-practice';
const start = new Date(1000),
  end = new Date(2000);
const quote = new Map([['BTC', 'USDC']]);
const open = {
  fillId: 'a',
  symbol: 'BTC',
  filledAt: start,
  realisedPnl: null,
  feeAsset: 'USDC',
  venueFee: amount('0.01'),
  builderFee: amount('0.03'),
};
const close = { ...open, fillId: 'b', realisedPnl: amount('12'), settledPnl: amount('11.5'), settlementAdjustment: amount('-0.1') };
const funding = { paymentId: 'one', periodAt: start, asset: 'USDC', amount: amount('-1.01') };
it('includes both fees, booked settlement and signed funding exactly once', () => {
  expect(bookedNet([open, close], [funding], { quoteOf: quote, asset: 'USDC', from: start, until: end })).toBe(amount('10.31'));
  expect(
    bookedNet([{ ...close, filledAt: end }], [{ ...funding, periodAt: end }], { quoteOf: quote, asset: 'USDC', from: start, until: end }),
  ).toBe(ZERO);
});
it('refuses to reward duplicate history or unknown costs', () => {
  expect(() => bookedNet([open, open], [], { quoteOf: quote, asset: 'USDC', from: start, until: end })).toThrow();
  expect(() => bookedNet([], [funding, funding], { quoteOf: quote, asset: 'USDC', from: start, until: end })).toThrow();
  expect(() => bookedNet([{ ...open, feeAsset: 'BTC' }], [], { quoteOf: quote, asset: 'USDC', from: start, until: end })).toThrow();
});

it('allows the served practice venue only when the same account has settled through the requested cutoff', async () => {
  const { readRealised } = await import('./internal-realised.js');
  const { PRACTICE_VENUE_ID } = await import('@intafaced/venue-contracts');
  const venueId = PRACTICE_VENUE_ID;
  const held = { venueId, account: '1', asOf: end, reportedAt: start, value: [] };
  const venue = {
    venue: { id: String(venueId) },
    markets: async () => ({ value: [] }),
    fills: async () => ({ ...held, reportedAt: end }),
    fundingPayments: async () => held,
    practiceEarnings: async () => ({ ...held, value: ZERO }),
  };
  const deps = {
    now: () => end,
    venue: async () => venue,
    store: { ownerSignedAccounts: async () => [{ owner: 'alice', subAccount: null }] },
  };
  const read = () => readRealised(deps, { userId: 'alice', asset: 'USDC', since: start, until: end, net: true });
  await expect(read()).rejects.toThrow('still being read');
  held.reportedAt = end;
  await expect(read()).resolves.toMatchObject({ basis: 'net', venueId: 'intafaced-practice', realised: '0' });
  venue.venue.id = 'outside';
  await expect(read()).rejects.toThrow('Practice accounts only');
});

it('only reports a signed, completed withdrawal for the matching practice account, key, destination and amount', async () => {
  const { completedPayday } = await import('./internal-realised.js');
  const { PRACTICE_VENUE_ID: venueId } = await import('@intafaced/venue-contracts');
  const key = 'pay-yourself:rule:10000000-0000-4000-8000-000000000000:1234';
  const intent = { kind: 'withdraw', withdrawalKey: key, asset: 'USDC', amount: amount('22.50'), destination: 'spending' };
  const action = {
    userId: 'alice',
    businessKey: key,
    signature: {},
    prepared: { venueId, intent, nonce: '12', account: { venueId, owner: 'Alice', subAccount: null } },
  };
  const move = { nonce: '12', asset: 'USDC', amount: intent.amount, destination: 'spending', status: 'done', txHash: 'settled' };
  const check = (patch = {}, who = 'alice', owner = action) =>
    completedPayday(
      owner as never,
      { venue: { id: venueId }, withdrawal: async () => ({ value: { ...move, ...patch } }) as never },
      { userId: who, key },
    );
  expect(await check()).toMatchObject({ owner: 'alice', nonce: '12', amount: '22.5', txHash: 'settled' });
  expect(await check({}, 'bob')).toBeNull();
  expect(await check({}, 'alice', { ...action, businessKey: key + ':retry:2' })).toMatchObject({ txHash: 'settled' });
  for (const wrong of [
    { nonce: '13' },
    { destination: 'elsewhere' },
    { amount: amount('22') },
    { status: 'pending' },
    { status: 'failed' },
    { txHash: '' },
  ])
    expect(await check(wrong)).toBeNull();
  expect(await check({}, 'alice', { ...action, businessKey: 'another week' })).toBeNull();
});

it('books a coin fee at purchase and the remaining cost over partial sales across weeks', () => {
  const symbol = 'BTC-USDC';
  const quoteOf = new Map([[symbol, 'USDC']]);
  const buy = { ...open, symbol, side: 'buy' as const, price: amount('100'), amount: amount('1'), feeAsset: 'BTC', builderFee: ZERO };
  const sell = {
    ...buy,
    side: 'sell' as const,
    fillId: 'sell',
    price: amount('80'),
    amount: amount('0.5'),
    feeAsset: 'USDC',
    filledAt: end,
  };
  const rest = { ...sell, fillId: 'rest', amount: amount('0.49'), price: amount('110') };
  const read = (from: Date, until: Date) => bookedNet([buy, sell, rest], [], { quoteOf, asset: 'USDC', from, until });
  expect(read(start, end)).toBe(amount('-1'));
  expect(read(end, new Date(3000))).toBe(amount('-5.12'));
  expect(read(start, new Date(3000))).toBe(amount('-6.12'));
  expect(() => bookedNet([sell], [], { quoteOf, asset: 'USDC', from: end, until: new Date(3000) })).toThrow('Unknown opening cost');
});

it('reads each signed wallet once even when an account beside it was signed too', async () => {
  const { readRealised } = await import('./internal-realised.js');
  const { PRACTICE_VENUE_ID: venueId } = await import('@intafaced/venue-contracts');
  const calls: string[] = [];
  const venue = {
    venue: { id: venueId },
    markets: async () => ({ value: [] }),
    fills: async () => ({ asOf: end, value: [] }),
    practiceEarnings: async ({ owner }: { owner: string }) => {
      calls.push(owner);
      return { venueId, account: owner, asOf: end, reportedAt: end, value: owner === 'alice' ? amount('-711.6759') : amount('10') };
    },
  };
  const store = {
    ownerSignedAccounts: async () => [
      { owner: 'Alice', subAccount: null },
      { owner: 'alice', subAccount: 'one' },
      { owner: 'second', subAccount: 'two' },
    ],
  };
  const read = await readRealised(
    { venue: async () => venue, store, now: () => end },
    { userId: 'one', asset: 'USDC', since: start, until: end, net: true },
  );
  expect(calls).toEqual(['alice', 'second']);
  expect(read.realised).toBe('-701.6759');
});
