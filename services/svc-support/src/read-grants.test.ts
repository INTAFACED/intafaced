import { describe, expect, it } from 'vitest';
import { MemoryReadGrantBook, ReadGrants } from './read-grants.js';
import { MemorySupportStore } from './store.js';
import { SupportService } from './support-service.js';
import { MemoryLinkBook, TicketLinks } from './ticket-links.js';
import { WithdrawalFreezes } from './withdrawal-freeze.js';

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

// Catches: a customer reading what staff wrote about them, a card number or a recovery phrase stored because one of the ways to write stopped asking, and
// a freeze recorded for a closed request; only an old walk of the console held these, and the finder's own test never writes a comment.
describe('what is written on a request', () => {
  const PHRASE = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
  async function request() {
    const store = new MemorySupportStore();
    const support = new SupportService(store);
    const { id: ticketId } = await support.createTicket({ userId: ANN, category: 'account', subject: 'TEST help', body: 'TEST please' });
    return { store, support, ticketId };
  }

  it('a note for staff only is read by staff and never by the customer', async () => {
    const { store, support, ticketId } = await request();
    await store.addComment({ ticketId, authorId: DESK, authorRole: 'operator', visibility: 'internal', body: 'TEST she called twice' });
    await support.comment({ userId: DESK, ticketId, body: 'TEST we are on it', asOperator: true });
    const read = async (who: { userId: string; asOperator?: boolean }) =>
      (await support.listComments({ ...who, ticketId, limit: 50 })).map((one) => one.body);
    const staff = await read({ userId: DESK, asOperator: true });
    expect(staff).toContain('TEST she called twice');
    expect(staff).toContain('TEST we are on it');
    const hers = await read({ userId: ANN });
    expect(hers).toContain('TEST we are on it');
    expect(hers).not.toContain('TEST she called twice');
    expect(await read({ userId: ANN, asOperator: true })).toEqual(hers);
  });

  it('a customer takes only their own requests with them, and another one’s reads as not there', async () => {
    const { support, ticketId } = await request();
    const limit = 50;
    await support.comment({ userId: DESK, ticketId, body: 'TEST we are on it', asOperator: true });
    expect((await support.listMyTickets({ userId: ANN, limit })).map((one) => one.id)).toEqual([ticketId]);
    expect(await support.listMyTickets({ userId: BEN, limit })).toEqual([]);
    for (const asOperator of [undefined, false])
      await expect(
        support.listComments({ userId: BEN, ticketId, limit, ...(asOperator === undefined ? {} : { asOperator }) }),
      ).rejects.toMatchObject({
        code: 'support.not_found',
      });
  });

  it.each(['TEST my card is 4111 1111 1111 1111', `TEST ${PHRASE}`])('refuses and stores nothing of: %s', async (body) => {
    const { support, ticketId } = await request();
    const all = () => support.listComments({ userId: DESK, ticketId, asOperator: true, limit: 50 });
    const before = await all();
    for (const write of [
      () => support.comment({ userId: ANN, ticketId, body }),
      () => support.comment({ userId: DESK, ticketId, body, asOperator: true }),
    ])
      await expect(write()).rejects.toMatchObject({ code: 'support.comment_secret_refused' });
    expect(await all()).toEqual(before);
  });

  it('a withdrawal freeze is asked for the customer the request belongs to, and a closed request asks for none', async () => {
    const { support, ticketId } = await request();
    const asked: string[] = [];
    const freezes = new WithdrawalFreezes(support, {
      freeze: async (input) => {
        asked.push(input.userId);
        return {
          recordedBy: 'svc-identity',
          lock: { userId: input.userId, locked: true, lockedAt: null, setBy: 'support', unlockRequestedAt: null, unlocksAt: null },
          changed: true,
          auditId: BEN,
          recordedAt: '2026-12-25T00:00:00.000Z',
        };
      },
      records: async () => null,
    });
    expect(await freezes.request(DESK, { ticketId, reason: 'TEST taken over' })).toMatchObject({ lock: { userId: ANN, locked: true } });
    await support.setStatus({ operatorId: DESK, ticketId, status: 'closed' });
    await expect(freezes.request(DESK, { ticketId, reason: 'TEST again' })).rejects.toMatchObject({ code: 'support.ticket_closed' });
    expect(asked).toEqual([ANN]);
  });
});
