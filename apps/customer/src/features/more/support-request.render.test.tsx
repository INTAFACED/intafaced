// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TestSessionProvider } from '../session';
import { Support } from './Support';

const TICKET = '7b0d7f1e-3c1a-4d2e-9f00-0000000000a1';
const ticket = {
  id: '7b0d7f1e-3c1a-4d2e-9f00-0000000000a1',
  userId: '7b0d7f1e-3c1a-4d2e-9f00-0000000000b2',
  category: 'account',
  subject: 'TEST deposit not showing',
  body: 'TEST I sent it at 14:32.',
  status: 'pending',
  customerStatus: 'awaiting_reply',
  assigneeId: null,
  createdAt: '2026-12-01T14:40:00.000Z',
  updatedAt: '2026-12-01T15:04:00.000Z',
};
const comment = {
  id: '7b0d7f1e-3c1a-4d2e-9f00-0000000000d4',
  ticketId: ticket.id,
  authorId: '7b0d7f1e-3c1a-4d2e-9f00-0000000000c3',
  authorRole: 'operator',
  visibility: 'public',
  body: 'TEST Could you send a screenshot?',
  createdAt: '2026-12-01T15:04:00.000Z',
};
const operator = comment.authorId;
const opened = {
  id: '7b0d7f1e-3c1a-4d2e-9f00-0000000000e5',
  ticketId: ticket.id,
  sequence: 1,
  kind: 'opened',
  actorId: ticket.userId,
  actorRole: 'user',
  fromStatus: null,
  toStatus: null,
  note: null,
  occurredAt: '2026-12-01T14:40:00.000Z',
};
const reads: Record<string, unknown> = {
  get: ticket,
  listComments: [comment],
  events: [opened],
  requestTeam: [{ id: operator, name: 'Rani' }],
  myLinkedRecords: [
    {
      kind: 'deposit',
      recordId: 'TEST-1',
      linkedAt: comment.createdAt,
      facts: { at: '2026-12-01T14:33:00.000Z', state: 'done', asset: 'USDC', amount: '2000', side: null },
    },
  ],
  ticketAttachments: [],
  attachmentLimits: { maxBytes: 1_048_576, maxCount: 5, allowedTypes: ['image/png'], missing: null, revision: 1, updatedAt: null },
  readAccess: { ticketId: ticket.id, grant: null, reads: [] },
  listMine: [ticket],
  ratedMine: [],
  searchKb: [],
  myTicketProperties: { status: 'ok', priority: { value: 'high' }, ticketType: { value: 'problem' } },
};
const api = {
  canWrite: () => true,
  call: async (record: { path: string }) =>
    record.path in reads ? { ok: true, data: reads[record.path] } : { ok: false, reason: 'unreachable', message: 'TEST off' },
};
const heldSession = { api, userId: ticket.userId, session: { accessToken: 'token' } };

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T16:00:00.000Z') });
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const textOf = (node: Element | null | undefined) => node?.textContent ?? '';

describe('a support request is the drawn screen', () => {
  // Catches: the request page growing back what the drawing leaves out, or losing a drawn part; every piece still typechecks on its own and the journeys read single words, not the whole page.
  it('draws the conversation, Details, Allow support to read and the requests beside it; everything else opens from the status', async () => {
    const path = `/support/tickets/${TICKET}`;
    history.replaceState(null, '', path);
    root = createRoot(host);
    await act(async () =>
      root.render(
        <TestSessionProvider value={heldSession}>
          <Support path={path} />
        </TestSessionProvider>,
      ),
    );
    await act(async () => undefined);
    const scope = host.querySelector('[data-room="support-request"][data-system="app"]')!;
    expect(textOf(scope.querySelector('h1, h2'))).toBe('TEST deposit not showing');
    expect(textOf(scope.querySelector('[data-testid="support-status"]'))).toBe('Awaiting your reply');
    expect(textOf(scope.querySelector('.app-msg--me'))).toContain('TEST I sent it at 14:32.');
    const team = textOf(scope.querySelector('.app-msg[data-author="team"]'));
    expect(team).toContain('Rani from Support');
    expect(team).toContain('TEST Could you send a screenshot?');
    expect(textOf(scope.querySelector('[data-testid="support-linked-record"]'))).toContain('2,000 USDC');
    const details = scope.querySelector('[data-testid="support-detail-head"]')!;
    expect([...details.querySelectorAll('dt')].map(textOf)).toEqual(['Status', 'Request', 'Type', 'Topic', 'Opened']);
    expect([...scope.querySelectorAll(':is(.app-ledger-list, .app-panel) > .app-panel__head > :is(h2, h3)')].map(textOf).slice(-2)).toEqual(
      ['Details', 'Allow support to read'],
    );
    expect(scope.querySelector('nav[aria-label="Your requests"]')).not.toBeNull();
    expect([...scope.querySelectorAll('.app-composer .app-key')].map(textOf)).toEqual(['Send reply']);
    for (const undrawn of ['Priority', 'Last activity', 'Close this request', 'Check for new replies', 'Help articles'])
      expect(textOf(scope), undrawn).not.toContain(undrawn);

    await act(async () => details.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
    const about = textOf(document.querySelector('dialog'));
    for (const moved of ['PriorityHigh', 'Last activity', 'Close this request', 'Check for new replies'])
      expect(about, moved).toContain(moved);
  });
});

describe('one way to write a time on a support request (#15595)', () => {
  // Catches: the request's history writing its own date style (12/1/2026, 2:40:00 PM) beside the thread's 1 Dec, 14:40,
  // so one panel shows two clocks; both are text, so types pass it. The drawn thread states the day once (Opened …) and
  // writes a message on that same day as its clock alone.
  it('writes every time on the page in the one form the thread uses', async () => {
    const path = `/support/tickets/${TICKET}`;
    history.replaceState(null, '', path);
    root = createRoot(host);
    await act(async () =>
      root.render(
        <TestSessionProvider value={heldSession}>
          <Support path={path} />
        </TestSessionProvider>,
      ),
    );
    await act(async () => undefined);
    const times = [...host.querySelectorAll('time')].map((node) => node.textContent);
    expect(times.length).toBeGreaterThan(0);
    expect(times.every((text) => /^(\d{1,2} [A-Z][a-z]{2}, )?\d{2}:\d{2}( UTC(\+8)?)?$/.test(text ?? ''))).toBe(true);
    expect(host.textContent).toMatch(/Opened\s*(Today|Yesterday|\d{1,2} [A-Z][a-z]{2}), \d{2}:\d{2}/);
    expect(host.textContent).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{4}|\d:\d{2}:\d{2}|\b[AP]M\b/);
  });
});
