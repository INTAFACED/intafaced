import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resource } from '../../shared/resource';
import type { ApprovalRequest } from './withdrawal-approval-reads';

const owner = '11111111-1111-4111-8111-111111111111';
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const base = {
  id,
  userId: owner,
  assetId: 'USDT',
  amount: '60',
  rail: 'card-sandbox',
  destination: { kind: 'bank', ref: 'private' },
  networkId: null,
  clientRef: 'w-1',
  teamAccountId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  requiredApprovals: 2,
  approvalCount: 1,
  approvedByMe: false,
  holdAtSubmit: true,
  status: 'pending',
  failureCode: null,
  expiresAt: '2026-10-21T09:20:00Z',
  createdAt: '2026-10-20T09:20:00Z',
  decidedAt: null,
} as ApprovalRequest;

let viewer: string | null = owner;
let resource: Resource<unknown> = { status: 'loading' };
vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  useSession: () => ({ api: {}, userId: viewer }),
}));
vi.mock('../../shared/resource', async (original) => ({
  ...(await original<typeof import('../../shared/resource')>()),
  useResource: () => ({ resource, reload: () => undefined }),
}));
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { WithdrawalApprovals } from './WithdrawalApprovals';

const page = (search = '') => renderToStaticMarkup(<WithdrawalApprovals context={{ current: () => true }} search={search} />);

beforeEach(() => {
  viewer = owner;
  resource = { status: 'ready', data: [base] };
});

describe('the withdrawal approvals room', () => {
  it('shows the network a send goes out on beside its destination', () => {
    resource = { status: 'ready', data: { ...base, rail: 'crypto-native', networkId: 'base-sepolia' } };
    expect(page(`?requestId=${id}`)).toMatch(/Destination.*Network<\/dt><dd[^>]*><span lang="und">base-sepolia<\/span>/s);
  });
  it('shows an approver Approve and Reject, both off, with the real blocker named', () => {
    viewer = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    resource = { status: 'ready', data: base };
    const html = page(`?requestId=${id}`);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Approve<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Reject<\/button>/);
    expect(html).toContain('withdrawal sign-in step');
    expect(html).not.toMatch(/<button[^>]*>Cancel request<\/button>/);
  });
});
