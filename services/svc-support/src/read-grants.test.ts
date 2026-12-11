import { describe, expect, it } from 'vitest';
import type { SupportTicket } from '@intafaced/contracts';
import { createReadOwners, MemoryReadGrantBook, ReadGrants, type ReadOwners } from './read-grants.js';
import { SupportError } from './support-service.js';
import type { VerificationAuditRow } from './verification-checks.js';

const OPERATOR = '33333333-3333-4333-8333-333333333333';
const CUSTOMER = '44444444-4444-4444-8444-444444444444';
const TICKET = '55555555-5555-4555-8555-555555555555';
const W1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AT = new Date('2026-11-23T03:00:00.000Z');

function desk(owners: ReadOwners = { balance: async () => ({ USDT: { free: '20', used: '0', total: '20' } }) }) {
  const book = new MemoryReadGrantBook();
  const ticket = { status: 'open' as SupportTicket['status'] };
  const clock = { at: AT };
  const trail: VerificationAuditRow[] = [];
  const reads = new ReadGrants({
    book,
    support: {
      getTicket: async (input) => {
        if (input.ticketId !== TICKET || (input.asOperator !== true && input.userId !== CUSTOMER))
          throw new SupportError('ticket not found', 'support.not_found');
        return { id: TICKET, userId: CUSTOMER, status: ticket.status } as SupportTicket;
      },
    },
    linkedWithdrawals: async () => [W1],
    owners,
    audit: async (row) => void trail.push(row),
    now: () => clock.at,
  });
  return { reads, book, ticket, clock, trail };
}


describe('with the custody layer off, where a linked withdrawal went is svc-trade’s answer', () => {
  const SECRET = 'TEST-support-internal-secret-0123456789abcdef';
  const venue = async (ask: { userId: string; withdrawalIds: string[] }) =>
    ask.withdrawalIds.map((withdrawalId) => ({ withdrawalId, destination: { kind: 'wallet', ref: '0xabc' } }));

  it('asks svc-trade’s venue withdrawals door, never svc-pay, and answers its destination under the grant', async () => {
    const owners = createReadOwners({ payUrl: 'http://pay.invalid', internalSecret: SECRET, venueWithdrawals: venue });
    expect(owners.destinations).toBe(venue);
    const { reads, book } = desk(owners);
    await reads.grant(CUSTOMER, { ticketId: TICKET, seconds: 60 });
    const answer = await reads.read(OPERATOR, TICKET, 'destination');
    expect(answer).toMatchObject({
      kind: 'destination',
      withdrawals: [{ withdrawalId: W1, destination: { kind: 'wallet', ref: '0xabc' } }],
    });
    expect(book.rows.map((r) => r.kind)).toEqual(['destination']);
  });

  it('with no svc-trade to ask, the destination read refuses naming its owner, even with svc-pay wired', async () => {
    const owners = createReadOwners({ payUrl: 'http://pay.invalid', internalSecret: SECRET, venueWithdrawals: null });
    expect(owners.destinations).toBeUndefined();
    const { reads, book } = desk(owners);
    await reads.grant(CUSTOMER, { ticketId: TICKET, seconds: 60 });
    await expect(reads.read(OPERATOR, TICKET, 'destination')).rejects.toMatchObject({ code: 'support.disclosure_unwired' });
    expect(book.rows).toEqual([]);
  });
});
