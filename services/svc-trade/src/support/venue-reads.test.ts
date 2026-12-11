import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenueAccount } from '@intafaced/venue-contracts';
import { venueLinks, type SupportVenueLinkSource } from './venue-reads.js';

/**
 * Support's reads on the launch desk (J-support-public-20 #2): with the custody layer off, the customer's balance
 * is their own venue accounts', read from the venue, and a withdrawal support may link is one their own wallet signed.
 */

const USER = '11111111-1111-4111-8111-111111111111';
const A = '0xaaaa000000000000000000000000000000000001';
const B = '0xbbbb000000000000000000000000000000000002';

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
