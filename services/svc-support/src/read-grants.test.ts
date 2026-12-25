import { describe, expect, it } from 'vitest';
import { MemoryReadGrantBook, ReadGrants } from './read-grants.js';
import { MemorySupportStore } from './store.js';
import { SupportService } from './support-service.js';
import { MemoryLinkBook, TicketLinks } from './ticket-links.js';

const ANN = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';
const DESK = '33333333-3333-4333-8333-333333333333';
const WITHDRAWALS: Record<string, string[]> = { [ANN]: ['wd-ann-1', 'wd-ann-2'], [BEN]: ['wd-ben-1'] };

async function desk() {
  let now = new Date('2026-12-25T00:00:00.000Z');
  const support = new SupportService(new MemorySupportStore());
  const ticketOf = async (userId: string) =>
    (
      await support.createTicket({
        userId,
        category: 'deposit_withdraw',
        subject: 'TEST where is my withdrawal',
        body: 'TEST it is not here yet',
      })
    ).id;
  const asked: string[] = [];
  const venue = async ({ userId, withdrawalIds }: { userId: string; withdrawalIds: string[] }) =>
    withdrawalIds
      .filter((id) => WITHDRAWALS[userId]!.includes(id))
      .map((withdrawalId) => ({ withdrawalId, destination: { kind: 'address', ref: `TEST-${withdrawalId}` } }));
  const links = new TicketLinks(new MemoryLinkBook(), support, venue);
  const trail: string[] = [];
  const reads = new ReadGrants({
    book: new MemoryReadGrantBook(),
    support,
    linkedWithdrawals: async (ticketId) => (await links.list(DESK, ticketId)).map((link) => link.recordId),
    owners: {
      balance: async (userId) => {
        asked.push(userId);
        return { USDC: { free: userId === ANN ? '10.5' : '99', used: '0', total: userId === ANN ? '10.5' : '99' } };
      },
      destinations: venue,
    },
    audit: async ({ outcome }) => void trail.push(outcome),
    now: () => now,
  });
  return {
    reads,
    links,
    asked,
    trail,
    anns: await ticketOf(ANN),
    bens: await ticketOf(BEN),
    later: (seconds: number) => void (now = new Date(now.getTime() + seconds * 1000)),
  };
}

// Catches: staff reading what a customer holds without that customer's leave, after it ended, or under a leave somebody else gave; every type and
// route is the same either way, and the only other test here replays recorded bytes.
describe('support reads a customer’s money only with that customer’s leave', () => {
  it('nothing before the leave and nothing after it ends, and every read is told to the customer', async () => {
    const { reads, asked, trail, anns, later } = await desk();
    await expect(reads.read(DESK, anns, 'balance')).rejects.toMatchObject({ code: 'support.read_grant_required', missingKey: 'none' });
    expect(asked).toEqual([]);

    await reads.grant(ANN, { ticketId: anns, seconds: 600 });
    later(599);
    expect(await reads.read(DESK, anns, 'balance')).toMatchObject({ balances: { USDC: { free: '10.5', used: '0', total: '10.5' } } });
    later(1);
    await expect(reads.read(DESK, anns, 'balance')).rejects.toMatchObject({ code: 'support.read_grant_required', missingKey: 'expired' });

    expect(asked).toEqual([ANN]);
    expect(trail).toEqual(['support.read_grant_required', 'read', 'support.read_grant_required']);
    expect((await reads.access(ANN, anns)).reads).toEqual([{ kind: 'balance', readBy: DESK, readAt: '2026-12-25T00:09:59.000Z' }]);
  });

  it('nobody gives leave for another person, sees who read them, or opens a second request with it', async () => {
    const { reads, asked, anns, bens } = await desk();
    await expect(reads.grant(BEN, { ticketId: anns, seconds: 600 })).rejects.toMatchObject({ code: 'support.not_found' });
    await expect(reads.access(BEN, anns)).rejects.toMatchObject({ code: 'support.not_found' });
    await reads.grant(BEN, { ticketId: bens, seconds: 600 });
    await expect(reads.read(DESK, anns, 'balance')).rejects.toMatchObject({ code: 'support.read_grant_required' });
    expect(asked).toEqual([]);
  });

  it('shows where a withdrawal went only when it is this customer’s own and stands on the request', async () => {
    const { reads, links, anns } = await desk();
    await reads.grant(ANN, { ticketId: anns, seconds: 600 });
    await expect(reads.read(DESK, anns, 'destination')).rejects.toMatchObject({ code: 'support.read_withdrawal_unlinked' });
    await expect(links.link(DESK, { ticketId: anns, kind: 'withdrawal', recordId: 'wd-ben-1' })).rejects.toMatchObject({
      code: 'support.link_record_not_owned',
    });
    await links.link(DESK, { ticketId: anns, kind: 'withdrawal', recordId: 'wd-ann-1' });
    expect(await reads.read(DESK, anns, 'destination')).toMatchObject({
      withdrawals: [{ withdrawalId: 'wd-ann-1', destination: { ref: 'TEST-wd-ann-1' } }],
    });
  });
});
