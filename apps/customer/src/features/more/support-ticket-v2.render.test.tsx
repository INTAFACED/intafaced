// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../session';
import { Support } from './Support';

const TICKET_ID = '7b0d7f1e-3c1a-4d2e-9f00-0000000000a1';
const ticket = {
  id: TICKET_ID,
  userId: '7b0d7f1e-3c1a-4d2e-9f00-0000000000b2',
  category: 'account',
  subject: 'Deposit status check',
  body: 'Checking my recent transfer.',
  status: 'open',
  customerStatus: 'open',
  assigneeId: null,
  createdAt: '2026-12-01T14:40:00.000Z',
  updatedAt: '2026-12-01T15:04:00.000Z',
};

const reads: Record<string, unknown> = {
  get: ticket,
  listComments: [],
  events: [],
  requestTeam: [],
  myLinkedRecords: [],
  ticketAttachments: [],
  attachmentLimits: { maxBytes: 1_048_576, maxCount: 5, allowedTypes: ['image/png'], missing: null, revision: 1, updatedAt: null },
  readAccess: { ticketId: ticket.id, grant: null, reads: [] },
  listMine: [ticket],
  ratedMine: [],
  searchKb: [],
  myTicketProperties: { status: 'ok', priority: { value: 'normal' }, ticketType: { value: 'question' } },
};

const api = {
  canWrite: () => true,
  call: async (record: { path: string }) =>
    record.path in reads ? { ok: true, data: reads[record.path] } : { ok: false, reason: 'unreachable', message: 'stub' },
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T16:00:00.000Z') });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('V2 Support ticket right-column non-clipped layout (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: SupportReadAccess reverting to two-column .app-fields--two inside the narrow Col span={4} side rail, which clips the action button at 1440px and 390px.
  it('stacks SupportReadAccess controls single-column in the side rail so 1440px and 390px never clip (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    const path = `/support/tickets/${TICKET_ID}`;
    history.replaceState(null, '', path);
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ api, userId: ticket.userId, session: { accessToken: 'tok' } }}>
          <Support path={path} />
        </TestSessionProvider>,
      );
    });
    await act(async () => undefined);
    const readAccess = host.querySelector('[data-testid="support-read-access"]');
    expect(readAccess).not.toBeNull();
    expect(readAccess?.querySelector('.app-fields--two')).toBeNull();
    expect(readAccess?.querySelector('.app-fields')).not.toBeNull();
    expect(readAccess?.querySelector('select')).not.toBeNull();
    expect(readAccess?.querySelector('button.app-key')).not.toBeNull();
  });
});
