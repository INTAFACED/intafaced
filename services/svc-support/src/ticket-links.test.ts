import { describe, expect, it } from 'vitest';
import type { SupportTicket } from '@intafaced/contracts';
import { MemoryLinkBook, TicketLinks, type PayOwnership } from './ticket-links.js';
import type { TicketOrderReadResult, TicketOrderSource } from './ticket-order.js';

const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const OPERATOR = 'op-1';
const MINE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const THEIRS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2026-11-09T12:00:00.000Z');

const ticket = (over: Partial<SupportTicket> = {}): SupportTicket =>
  ({
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    userId: CUSTOMER,
    category: 'deposit_withdraw',
    status: 'open',
    subject: 'TEST withdrawal missing',
    createdAt: '2026-11-09T10:00:00.000Z',
    assigneeId: null,
    ...over,
  }) as SupportTicket;

function orders(): TicketOrderSource {
  const snap = (orderId: string, userId: string, status: string): TicketOrderReadResult => ({
    kind: 'order',
    order: { orderId, userId, status, symbol: 'BTC/USDT', side: 'buy', filledQuantity: '0', feeAsset: 'USDT', feeAmount: '0' } as never,
  });
  return {
    async read(id) {
      if (id === MINE) return snap(MINE, CUSTOMER, 'recovery_required');
      if (id === THEIRS) return snap(THEIRS, OTHER, 'open');
      return { kind: 'missing' };
    },
  };
}
const pay = (answer: boolean | null): PayOwnership => ({
  owned: async ({ recordId, userId }) => (answer === null ? null : answer && recordId === MINE && userId === CUSTOMER),
});

function links(t = ticket(), o: TicketOrderSource | null = orders(), p: PayOwnership | null = pay(true)) {
  const book = new MemoryLinkBook();
  return { book, links: new TicketLinks(book, { getTicket: async () => t }, o, p, () => NOW) };
}
const code = async (p: Promise<unknown>) =>
  p.then(
    () => 'linked',
    (err: { code?: string }) => err.code,
  );





describe('with the custody layer off, a withdrawal is the customer’s own venue withdrawal', () => {
  const KEY = 'withdraw:0xabc:draft1';
  const venue = (answer: 'mine' | 'none' | 'down') => async (ask: { userId: string; withdrawalIds: string[] }) =>
    answer === 'down'
      ? null
      : answer === 'mine' && ask.userId === CUSTOMER
        ? ask.withdrawalIds
            .filter((id) => id === KEY)
            .map((withdrawalId) => ({ withdrawalId, destination: { kind: 'wallet', ref: '0xabc' } }))
        : [];
  const offLinks = (answer: 'mine' | 'none' | 'down', t = ticket()) => {
    const book = new MemoryLinkBook();
    const asked: unknown[] = [];
    const p: PayOwnership = { owned: async (input) => (asked.push(input), true) };
    return { book, asked, links: new TicketLinks(book, { getTicket: async () => t }, orders(), p, () => NOW, venue(answer)) };
  };

  it('links one svc-trade answers is the customer’s, by its key, never asking svc-pay; again is the same link', async () => {
    const { links, asked } = offLinks('mine');
    const linked = await links.link(OPERATOR, { ticketId: ticket().id, kind: 'withdrawal', recordId: KEY });
    expect(linked).toEqual({
      ticketId: ticket().id,
      kind: 'withdrawal',
      recordId: KEY,
      recoveryRequired: false,
      linkedBy: OPERATOR,
      linkedAt: NOW.toISOString(),
    });
    expect(await links.link(OPERATOR, { ticketId: ticket().id, kind: 'withdrawal', recordId: KEY })).toEqual(linked);
    expect(asked).toEqual([]);
  });

  it('refuses another customer’s key, an unknown key and a key of no withdrawal shape the same way; links nothing', async () => {
    const { links, book } = offLinks('mine', ticket({ userId: OTHER }));
    for (const recordId of [KEY, 'withdraw:0xabc:other', 'x'])
      expect(await code(links.link(OPERATOR, { ticketId: ticket().id, kind: 'withdrawal', recordId }))).toBe(
        'support.link_record_not_owned',
      );
    expect(await book.list(ticket().id)).toEqual([]);
  });

  it('links nothing when svc-trade gives no answer, naming it', async () => {
    const { links, book } = offLinks('down');
    await expect(links.link(OPERATOR, { ticketId: ticket().id, kind: 'withdrawal', recordId: KEY })).rejects.toMatchObject({
      code: 'support.link_record_unverifiable',
      missingKey: 'svc-trade',
    });
    expect(await book.list(ticket().id)).toEqual([]);
  });
});

