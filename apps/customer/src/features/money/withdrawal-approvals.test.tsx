import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { TestResourceProvider, type Resource } from '../../shared/resource';
import { TestSessionProvider } from '../session';
import type { ApprovalRequest } from './withdrawal-approval-reads';
import { WithdrawalApprovals } from './WithdrawalApprovals';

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

const page = (search = '') =>
  renderToStaticMarkup(
    <TestSessionProvider value={{ api: {}, userId: viewer }}>
      <TestResourceProvider value={() => ({ resource, reload: () => undefined }) as never}>
        <WithdrawalApprovals context={{ current: () => true }} search={search} />
      </TestResourceProvider>
    </TestSessionProvider>,
  );

beforeEach(() => {
  viewer = owner;
  resource = { status: 'ready', data: [base] };
});

describe('the withdrawal approvals room', () => {
  it('shows the network a send goes out on beside its destination', () => {
    resource = { status: 'ready', data: { ...base, rail: 'crypto-native', networkId: 'base-sepolia' } };
    expect(page(`?requestId=${id}`)).toMatch(/Destination.*Network<\/dt><dd[^>]*><span lang="und">base-sepolia<\/span>/s);
  });
  it('says a request that leaves on no network has none, never a blank', () => {
    resource = { status: 'ready', data: { ...base, networkId: null } };
    expect(page(`?requestId=${id}`)).toContain('Not sent out on a network');
  });
});
