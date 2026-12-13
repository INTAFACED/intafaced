import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Resource } from '../../shared/resource';

const owner = '11111111-1111-4111-8111-111111111111';
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const change = {
  id,
  userId: owner,
  op: 'add',
  entryId: null,
  subject: { address: '0x1111111111111111111111111111111111111111', label: 'Cold', assetId: 'USDT', group: 'external_wallet' },
  requestHash: 'a'.repeat(64),
  teamAccountId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  requiredApprovals: 2,
  approvalCount: 1,
  approvedByMe: false,
  status: 'waiting',
  failureCode: null,
  createdAt: '2026-10-20T09:20:00Z',
  decidedAt: null,
};
let resources: Resource<unknown>[] = [];
let call = 0;
vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  useSession: () => ({ api: {}, userId: owner }),
}));
vi.mock('../../shared/resource', async (original) => ({
  ...(await original<typeof import('../../shared/resource')>()),
  useResource: () => ({ resource: resources[call++ % resources.length]!, reload: () => undefined }),
}));
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { WithdrawalAllowlist } from './WithdrawalAllowlist';

const page = (search = '') => {
  call = 0;
  return renderToStaticMarkup(<WithdrawalAllowlist context={{ current: () => true }} search={search} />);
};
describe('the withdrawal address list room', () => {
  it('lets the requester cancel a waiting change, and turns cancel off once it is decided', () => {
    resources = [{ status: 'ready', data: change }];
    expect(page(`?changeId=${id}`)).toMatch(/<button[^>]*>Cancel request<\/button>/);
    resources = [{ status: 'ready', data: { ...change, status: 'approved' } }];
    const html = page(`?changeId=${id}`);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Cancel request<\/button>/);
    expect(html).toContain('a'.repeat(64));
  });
});
