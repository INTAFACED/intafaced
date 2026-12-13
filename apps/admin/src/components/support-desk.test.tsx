import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SupportDeskView, type DeskViewProps } from './support-desk';
import type { SupportQueueView, SupportTicketView } from '@/lib/support/types';

const ME = '11111111-1111-4111-8111-111111111111';
const T1 = '22222222-2222-4222-8222-222222222222';
const U = '33333333-3333-4333-8333-333333333333';
const entry = (over: Record<string, unknown> = {}) => ({
  ticketId: T1,
  userId: U,
  category: 'account',
  status: 'open' as const,
  subject: 'Cannot sign in <script>x</script>',
  score: 10,
  ageMs: 3 * 3_600_000,
  createdAt: '2026-10-17T00:00:00.000Z',
  responseDue: null as { dueAt: string; targetMinutes: number } | null,
  ...over,
});
const queue = (entries = [entry()], limit = 100): SupportQueueView => ({
  asOf: '2026-10-17T03:00:00.000Z',
  queue: { kind: 'ok', data: { entries, limit } },
});
const ticket = (over: Record<string, unknown> = {}) => ({
  id: T1,
  userId: U,
  category: 'account' as const,
  subject: 'Cannot sign in',
  body: 'I lost my authenticator\n<b>please</b>',
  status: 'open' as const,
  assigneeId: null,
  createdAt: '2026-10-17T00:00:00.000Z',
  updatedAt: '2026-10-17T00:00:00.000Z',
  ...over,
});
const detail = (t = ticket()): SupportTicketView => ({
  asOf: '2026-10-17T03:01:00.000Z',
  detail: {
    kind: 'ok',
    data: {
      ticket: t,
      comments: {
        kind: 'ok',
        data: [
          {
            id: '44444444-4444-4444-8444-444444444444',
            ticketId: T1,
            authorId: U,
            authorRole: 'user',
            visibility: 'public',
            body: 'any update?',
            createdAt: '2026-10-17T01:00:00.000Z',
          },
        ],
      },
      events: {
        kind: 'ok',
        data: [
          {
            id: '55555555-5555-4555-8555-555555555555',
            ticketId: T1,
            sequence: 1,
            kind: 'opened',
            actorId: U,
            actorRole: 'user',
            fromStatus: null,
            toStatus: null,
            note: null,
            occurredAt: '2026-10-17T00:00:00.000Z',
          },
        ],
      },
      propertyChanges: {
        kind: 'ok',
        data: [
          {
            logId: '7',
            ticketId: T1,
            setBy: ME,
            reason: 'deadline',
            setAt: '2026-10-17T02:00:00.000Z',
            field: 'labels',
            from: [],
            to: ['vip', 'chargeback'],
          },
        ],
      },
    },
  },
});
const base: DeskViewProps = {
  queue: queue(),
  ticket: null,
  ticketId: null,
  userId: ME,
  loadingQueue: false,
  loadingTicket: false,
  arming: false,
  busy: false,
  reply: null,
  extras: null,
  loadingExtras: false,
  onActionDone: () => undefined,
  onRefresh: () => undefined,
  onOpen: () => undefined,
  onClose: () => undefined,
  onArm: () => undefined,
  onClaim: () => undefined,
  onClaimNext: () => undefined,
  claimingNext: false,
  nextReply: null,
};
const render = (over: Partial<DeskViewProps> = {}) => renderToStaticMarkup(<SupportDeskView {...base} {...over} />);

describe('the queue', () => {
  it('lists tickets with their wait, escaped, and says when it was read', () => {
    const html = render();
    expect(html).toContain('Cannot sign in &lt;script&gt;x&lt;/script&gt;');
    expect(html).not.toContain('<script>x');
    expect(html).toContain('3 h 0 min');
    expect(html).toContain('As of 03:00:00 UTC');
  });
});

describe('a ticket', () => {
  const open = (over: Partial<DeskViewProps> = {}) => render({ ticketId: T1, ticket: detail(), ...over });
  it('labels the customer as an account id and says why no handle is shown', () => {
    const html = open();
    expect(html).toContain('<dt>Customer account id</dt>');
    expect(html).toContain('No handle: svc-identity has no operator read that names an account from its id (back-end need 47).');
  });
});
