import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type { PlaceUserOrderIntent, UserVenueAccount, UserVenueOrder } from '@intafaced/venue-contracts';
import type { StoredVenueAction } from '../venue/prepared-action-store.js';
import { linkedRecords, venueLinks, type SupportLinkedSource, type SupportVenueLinkSource } from './venue-reads.js';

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

describe('what the customer reads of the records the team linked', () => {
  // Catches: the customer's request showing another account's order or a deposit as theirs; both are plain strings to the types, and no journey links a record that stopped being theirs.
  it('answers only records of this customer, as their venue account has them now', async () => {
    const row = partial<StoredVenueAction>({
      signature: { digest: '0x1', signature: '0xsigned', signedBy: A },
      createdAt: new Date('2026-12-01T09:31:00.000Z'),
      lastOutcome: null,
      prepared: partial<StoredVenueAction['prepared']>({
        intent: partial<PlaceUserOrderIntent>({ kind: 'place_order', symbol: 'BTC-PERP', side: 'sell', amount: parseAmount('0.05') }),
      }),
    });
    const source: SupportLinkedSource = {
      venue: async () => ({
        venue: { id: 'test-venue' },
        arrivals: async ({ owner }: UserVenueAccount) => ({
          value: [
            {
              arrivalId: owner === A ? 'dep:1' : 'dep:theirs',
              kind: 'deposit' as const,
              asset: 'USDC',
              amount: parseAmount('2000'),
              arrivedAt: new Date('2026-12-01T09:33:00.000Z'),
            },
          ],
        }),
        withdrawal: async () => ({ value: null }),
      }),
      store: {
        ownerSignedAccounts: async (userId: string) => (userId === USER ? [{ owner: A, subAccount: null }] : []),
        find: async (userId: string, key: string) => (userId === USER && key === 'order:a:1' ? row : null),
      },
      orderState: async () => ({ state: 'accepted', order: partial<UserVenueOrder>({ status: 'partially_filled' }) }),
    };
    const records = [
      { kind: 'deposit' as const, recordId: 'dep:1' },
      { kind: 'deposit' as const, recordId: 'dep:theirs' },
      { kind: 'order' as const, recordId: 'order:a:1' },
      { kind: 'withdrawal' as const, recordId: 'order:a:1' },
      { kind: 'order' as const, recordId: 'order:b:1' },
    ];
    const read = await linkedRecords(source, { userId: USER, records });
    expect(read.map(({ recordId, kind, facts }) => [kind, recordId, facts.state, facts.asset, facts.side])).toEqual([
      ['deposit', 'dep:1', 'done', 'USDC', null],
      ['order', 'order:a:1', 'part_done', 'BTC-PERP', 'sell'],
    ]);
    expect(await linkedRecords(source, { userId: '22222222-2222-4222-8222-222222222222', records })).toEqual([]);
  });
});
