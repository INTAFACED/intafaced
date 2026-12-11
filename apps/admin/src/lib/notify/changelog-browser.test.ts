import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchChangelogDesk } from './changelog-browser';

const ENTRY = {
  id: '33333333-3333-4333-8333-333333333333',
  title: 'TEST the legacy list is retired',
  body: 'TEST read the new list instead',
  status: 'draft',
  publishedAt: null,
  area: 'trading',
  breaking: true,
  addedOn: '2026-12-06',
  releaseOn: '2027-01-05',
  migrationNote: 'TEST call the new list',
  authorId: '11111111-1111-4111-8111-111111111111',
  createdAt: '2026-12-06T10:00:00.000Z',
};
const APPROVAL = {
  approvalId: 'approval-1',
  operationId: 'operation-1',
  targetId: ENTRY.id,
  status: 'PENDING',
  requesterId: ENTRY.authorId,
  approverId: null,
  createdAt: '2026-12-06T10:01:00.000Z',
};
const reply = (body: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(body)),
  );

afterEach(() => vi.unstubAllGlobals());

describe('changelog desk read again in the browser (J-developer-18 #4)', () => {
  it('takes the console’s own reply: a draft written since the first paint is on the desk', async () => {
    reply({
      entries: { kind: 'ok', data: [ENTRY, { ...ENTRY, id: '44444444-4444-4444-8444-444444444444', area: null }] },
      approvals: { kind: 'ok', data: [APPROVAL] },
      me: ENTRY.authorId,
      asOf: '2026-12-06T10:02:00.000Z',
    });
    const view = await fetchChangelogDesk();
    expect(view?.entries).toEqual({ kind: 'ok', data: [ENTRY, { ...ENTRY, id: '44444444-4444-4444-8444-444444444444', area: null }] });
    expect(view?.approvals).toEqual({ kind: 'ok', data: [APPROVAL] });
  });

  it('keeps a failed part as failed, and refuses a reply of any other shape', async () => {
    const failed = { kind: 'failed', message: 'svc-notify is down', code: null, notBuilt: false, forbidden: false };
    reply({ entries: failed, approvals: { kind: 'ok', data: [] }, me: ENTRY.authorId, asOf: '2026-12-06T10:02:00.000Z' });
    expect((await fetchChangelogDesk())?.entries).toEqual(failed);
    reply({ entries: { kind: 'ok', data: [{ ...ENTRY, area: 'billing' }] }, approvals: { kind: 'ok', data: [] }, me: 'x', asOf: 'y' });
    expect(await fetchChangelogDesk()).toBeNull();
  });
});
