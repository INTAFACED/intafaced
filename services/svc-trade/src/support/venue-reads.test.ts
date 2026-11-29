import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { AsOf, UserVenueAccount, UserVenueArrival, UserVenueDeposit } from '@intafaced/venue-contracts';
import { venueBalances, venueLinks, venueWithdrawals, type SupportDepositVenue, type SupportVenue } from './venue-reads.js';

/**
 * Support's reads on the launch desk (J-support-public-20 #2): with the custody layer off, the customer's balance
 * is their own venue accounts', read from the venue, and a withdrawal support may link is one their own wallet signed.
 */

const USER = '11111111-1111-4111-8111-111111111111';
const A = '0xaaaa000000000000000000000000000000000001';
const B = '0xbbbb000000000000000000000000000000000002';
const bal = (asset: string, free: string, locked: string, total: string) => ({
  asset,
  free: parseAmount(free),
  locked: parseAmount(locked),
  total: parseAmount(total),
});

function venueOf(by: Record<string, ReturnType<typeof bal>[]>, down = false): SupportVenue & { asked: UserVenueAccount[] } {
  const asked: UserVenueAccount[] = [];
  return {
    asked,
    venue: { id: 'test-venue' },
    async balances(account) {
      asked.push(account);
      if (down) throw new Error('venue down');
      return { value: by[`${account.owner}:${account.subAccount ?? ''}`] ?? [] };
    },
  };
}

describe("the customer's balance across their own venue accounts", () => {
  it('adds each asset across the accounts their wallet signed for, as the venue reports them; used is the venue’s locked', async () => {
    const venue = venueOf({
      [`${A}:`]: [bal('USDC', '40', '10', '50')],
      [`${B}:sub1`]: [bal('USDC', '5', '0', '5'), bal('BTC', '0.1', '0', '0.1')],
    });
    const store = {
      ownerSignedAccounts: async (userId: string, venueId: string) =>
        userId === USER && venueId === 'test-venue'
          ? [
              { owner: A, subAccount: null },
              { owner: B, subAccount: 'sub1' },
            ]
          : [],
    };
    expect(await venueBalances({ venue: async () => venue, store }, USER)).toEqual({
      BTC: { free: '0.1', used: '0', total: '0.1' },
      USDC: { free: '45', used: '10', total: '55' },
    });
    expect(venue.asked).toEqual([
      { venueId: 'test-venue', owner: A, subAccount: null },
      { venueId: 'test-venue', owner: B, subAccount: 'sub1' },
    ]);
  });

  it('a person with no account their wallet signed for holds nothing there', async () => {
    const venue = venueOf({});
    expect(await venueBalances({ venue: async () => venue, store: { ownerSignedAccounts: async () => [] } }, USER)).toEqual({});
    expect(venue.asked).toEqual([]);
  });

  it('a venue that fails, or a figure below zero, is no answer, never an empty or a made-up balance', async () => {
    const store = { ownerSignedAccounts: async () => [{ owner: A, subAccount: null }] };
    await expect(venueBalances({ venue: async () => venueOf({}, true), store }, USER)).rejects.toThrow('venue down');
    await expect(venueBalances({ venue: async () => venueOf({ [`${A}:`]: [bal('USDC', '-1', '0', '-1')] }), store }, USER)).rejects.toThrow(
      'below zero',
    );
  });
});

describe("the customer's own venue withdrawals, by key", () => {
  const rows = new Map<string, unknown>([
    [`${USER}|withdraw:a:1`, { signature: { signature: '0x' }, prepared: { intent: { kind: 'withdraw', destination: A.toUpperCase() } } }],
    [`${USER}|withdraw:a:unsigned`, { signature: null, prepared: { intent: { kind: 'withdraw', destination: A } } }],
    [`${USER}|order:a:1`, { signature: { signature: '0x' }, prepared: { intent: { kind: 'place_order' } } }],
  ]);
  const store = { find: async (userId: string, key: string) => (rows.get(`${userId}|${key}`) ?? null) as never };

  it('answers only a signed withdrawal of theirs, with the address it goes to; anything else is left out the same way', async () => {
    expect(
      await venueWithdrawals(store, USER, ['withdraw:a:1', 'withdraw:a:unsigned', 'order:a:1', 'withdraw:missing', 'withdraw:a:1']),
    ).toEqual([{ withdrawalId: 'withdraw:a:1', destination: { kind: 'wallet', ref: A } }]);
    expect(await venueWithdrawals(store, '22222222-2222-4222-8222-222222222222', ['withdraw:a:1'])).toEqual([]);
  });
});

describe("the customer's own venue orders and deposits, for a request's links (J-support-public-20 #1)", () => {
  const OTHER = '33333333-3333-4333-8333-333333333333';
  const at = new Date('2026-11-29T00:00:00Z');
  const placed = new Map<string, unknown>([
    [`${USER}|0xtook`, { lastOutcome: { definite: true, accepted: true } }],
    [`${USER}|0xrefused`, { lastOutcome: { definite: true, accepted: false } }],
    [`${USER}|0xlost`, { lastOutcome: { definite: false, reason: 'timeout' } }],
    [`${USER}|0xcrashed`, { lastOutcome: null }],
    [`${OTHER}|0xtheirs`, { lastOutcome: { definite: true, accepted: true } }],
  ]);
  const store = {
    placedOrder: async (userId: string, id: string) => (placed.get(`${userId}|${id}`) ?? null) as never,
    ownerSignedAccounts: async (userId: string) => (userId === USER ? [{ owner: A, subAccount: null }] : []),
  };
  const dated = <T>(value: T): AsOf<T> => ({ venueId: 'test-venue', value, asOf: at });
  const credits: UserVenueArrival[] = [
    { arrivalId: 'credited-1', kind: 'deposit', asset: 'USDC', amount: parseAmount('5'), arrivedAt: at },
    { arrivalId: 'in-1', kind: 'transfer_in', asset: 'USDC', amount: parseAmount('5'), arrivedAt: at },
  ];
  const seen: UserVenueDeposit[] = [
    {
      depositRef: '1:0xabc:0',
      txHash: '0xabc',
      asset: 'USDC',
      amount: parseAmount('5'),
      status: 'confirming',
      confirmations: 1,
      required: 6,
      reason: null,
      seenAt: at,
      explorerUrl: null,
    },
  ];
  const venue = (over: Partial<SupportDepositVenue> = {}): SupportDepositVenue => ({
    venue: { id: 'test-venue' },
    arrivals: async (account) => dated(account.owner === A ? credits : []),
    deposits: async (account) => dated(account.owner === A ? seen : []),
    ...over,
  });

  it('answers only their own signed orders; one with no definite answer recorded is recovery-required', async () => {
    const ids = ['0xtook', '0xrefused', '0xlost', '0xcrashed', '0xtheirs', '0xnone', '0xtook'];
    expect(await venueLinks({ store, venue: async () => venue() }, { userId: USER, kind: 'order', ids })).toEqual([
      { id: '0xtook', recoveryRequired: false },
      { id: '0xrefused', recoveryRequired: false },
      { id: '0xlost', recoveryRequired: true },
      { id: '0xcrashed', recoveryRequired: true },
    ]);
  });

  it("answers the deposits the venue credited or has seen on their own accounts, never a transfer in or another's", async () => {
    const ids = ['credited-1', '1:0xabc:0', 'in-1', 'nobody'];
    expect(await venueLinks({ store, venue: async () => venue() }, { userId: USER, kind: 'deposit', ids })).toEqual([
      { id: 'credited-1', recoveryRequired: false },
      { id: '1:0xabc:0', recoveryRequired: false },
    ]);
    expect(await venueLinks({ store, venue: async () => venue() }, { userId: OTHER, kind: 'deposit', ids })).toEqual([]);
  });

  it('a venue that fails or keeps no deposit record is no answer, never "not theirs"', async () => {
    const down = venue({
      arrivals: async () => {
        throw new Error('venue down');
      },
    });
    await expect(venueLinks({ store, venue: async () => down }, { userId: USER, kind: 'deposit', ids: ['credited-1'] })).rejects.toThrow(
      'venue down',
    );
    const none = { venue: { id: 'test-venue' } };
    await expect(venueLinks({ store, venue: async () => none }, { userId: USER, kind: 'deposit', ids: ['credited-1'] })).rejects.toThrow(
      'no deposit record',
    );
  });
});
