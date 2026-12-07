import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenueAccount } from '@intafaced/venue-contracts';
import { venueBalances, venueLinks, venueWithdrawals, type SupportVenue, type SupportVenueLinkSource } from './venue-reads.js';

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

describe("the customer's own venue orders and deposits, for a request's link (J-support-public-20 #1)", () => {
  const states: Record<string, 'accepted' | 'unknown' | 'refused' | 'not_sent'> = {
    'order:a:live': 'accepted',
    'order:a:lost': 'unknown',
    'order:a:refused': 'refused',
    'order:a:unsigned': 'not_sent',
  };
  const source = (arrivals?: Record<string, Array<{ arrivalId: string; kind: 'deposit' | 'transfer_in' }>>): SupportVenueLinkSource => ({
    venue: async () => ({
      venue: { id: 'test-venue' },
      ...(arrivals
        ? {
            arrivals: async (account: UserVenueAccount) => ({
              value: (arrivals[`${account.owner}:${account.subAccount ?? ''}`] ?? []).map((a) => ({
                ...a,
                asset: 'USDC',
                amount: parseAmount('1'),
                arrivedAt: new Date(0),
              })),
            }),
          }
        : {}),
    }),
    store: {
      ownerSignedAccounts: async (userId: string, venueId: string) =>
        userId === USER && venueId === 'test-venue' ? [{ owner: A, subAccount: null }] : [],
    },
    orderState: async (userId, key) => (userId === USER && states[key] ? { state: states[key]! } : null),
  });

  it('answers a signed order of theirs, unresolved only while the order read gives it as unknown; others left out', async () => {
    expect(
      await venueLinks(source(), {
        userId: USER,
        kind: 'order',
        recordIds: ['order:a:live', 'order:a:lost', 'order:a:refused', 'order:a:unsigned', 'order:missing', 'order:a:lost'],
      }),
    ).toEqual([
      { recordId: 'order:a:live', unresolved: false },
      { recordId: 'order:a:lost', unresolved: true },
      { recordId: 'order:a:refused', unresolved: false },
    ]);
    expect(
      await venueLinks(source(), { userId: '22222222-2222-4222-8222-222222222222', kind: 'order', recordIds: ['order:a:live'] }),
    ).toEqual([]);
  });

  it('answers a deposit the venue credited into their own account, never a transfer in or another account’s credit', async () => {
    const venue = source({
      [`${A}:`]: [
        { arrivalId: 'dep:1', kind: 'deposit' },
        { arrivalId: 'in:1', kind: 'transfer_in' },
      ],
      [`${B}:`]: [{ arrivalId: 'dep:theirs', kind: 'deposit' }],
    });
    expect(await venueLinks(venue, { userId: USER, kind: 'deposit', recordIds: ['dep:1', 'in:1', 'dep:theirs', 'dep:missing'] })).toEqual([
      { recordId: 'dep:1', unresolved: false },
    ]);
    expect(await venueLinks(venue, { userId: '22222222-2222-4222-8222-222222222222', kind: 'deposit', recordIds: ['dep:1'] })).toEqual([]);
  });

  it('a venue that keeps no record of credits gives no answer, never "not theirs"', async () => {
    await expect(venueLinks(source(), { userId: USER, kind: 'deposit', recordIds: ['dep:1'] })).rejects.toThrow(
      'keeps no record of credits',
    );
  });
});
