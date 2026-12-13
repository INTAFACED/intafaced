// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const TICKET = '7b0d7f1e-3c1a-4d2e-9f00-0000000000a1';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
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
    myTicketProperties: { status: 'ok', priority: { value: null }, ticketType: { value: 'problem' } },
  };
  const api = {
    canWrite: () => true,
    call: async (record: { path: string }) =>
      record.path in reads ? { ok: true, data: reads[record.path] } : { ok: false, reason: 'unreachable', message: 'TEST off' },
  };
  const held = { api, userId: ticket.userId, session: { accessToken: 'token' } };
  return { ...real, useApi: () => api, useSession: () => held };
});

import { Support } from './Support';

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

describe('a support request on the app design system (#15110)', () => {
  // Catches: /support/tickets/:ticketId falling back to the old kit; the journeys read its words, not the scope, the thread's sides or its one lime key.
  it('draws the thread in the app scope: the subject and status word, your message and the team reply as bubbles, Details beside it, one lime key', async () => {
    const path = `/support/tickets/${TICKET}`;
    history.replaceState(null, '', path);
    root = createRoot(host);
    await act(async () => root.render(<Support path={path} />));
    await act(async () => undefined);
    const scope = host.querySelector('[data-room="support-request"][data-system="app"]');
    expect(scope).not.toBeNull();
    expect(scope!.querySelector('h2')?.textContent).toBe('TEST deposit not showing');
    expect(scope!.querySelector('[data-testid="support-status"]')?.textContent).toBe('Awaiting your reply');
    const mine = scope!.querySelectorAll('.app-msg--me');
    expect(mine).toHaveLength(1);
    expect(mine[0]!.textContent).toContain('TEST I sent it at 14:32.');
    const team = scope!.querySelector('.app-msg[data-author="team"]');
    expect(team?.textContent).toContain('TEST Could you send a screenshot?');
    const details = scope!.querySelector('[data-testid="support-detail-head"]');
    expect(details?.textContent).toContain('Priority');
    expect(details?.textContent).toContain('None set');
    expect(details?.textContent).toContain('Problem');
    const lime = scope!.querySelectorAll('.app-key--lime');
    expect(lime).toHaveLength(1);
    expect(lime[0]!.textContent).toBe('Review reply');
    expect(lime[0]!.getAttribute('aria-disabled')).toBe('true');
    expect(scope!.querySelector('.lt-button')).toBeNull();
  });
});

describe('one way to write a time on a support request (#15595)', () => {
  // Catches: the request's history writing its own date style (12/1/2026, 2:40:00 PM) beside the thread's 1 Dec, 14:40,
  // so one panel shows two clocks; both are text, so types pass it.
  it('writes every time on the page in the one form the thread uses', async () => {
    const path = `/support/tickets/${TICKET}`;
    history.replaceState(null, '', path);
    root = createRoot(host);
    await act(async () => root.render(<Support path={path} />));
    await act(async () => undefined);
    const times = [...host.querySelectorAll('time')].map((node) => node.textContent);
    expect(times.length).toBeGreaterThan(0);
    expect(times.every((text) => /^\d{1,2} [A-Z][a-z]{2}, \d{2}:\d{2}( UTC(\+8)?)?$/.test(text ?? ''))).toBe(true);
    expect(host.textContent).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{4}|\d:\d{2}:\d{2}|\b[AP]M\b/);
  });
});
