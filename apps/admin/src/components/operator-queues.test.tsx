import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OperatorQueuesView, type OperatorQueuesViewProps } from './operator-queues';
import { parseKycQueueRow, type KycQueueSnapshot } from '@/lib/operator-queue-contract';
import type { ToolListItem } from '@/lib/operator-tools-browser';

const receivedAt = new Date('2026-08-31T12:00:00.000Z');
const row = {
  id: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  tier: 'full',
  jurisdiction: 'AT',
  status: 'pending',
  reviewedAt: null,
  expiresAt: null,
  createdAt: '2026-08-31T10:00:00.000Z',
  screeningHeld: false,
} as const;

function tool(id: string, wire: 'wired' | 'not-wired' = 'wired'): ToolListItem {
  return {
    id,
    group: 'identity',
    label: id,
    summary: id,
    procedure: id.replace('identity.', ''),
    edgeModule: 'identity',
    kind: id.endsWith('pending') ? 'query' : 'mutation',
    authority: 'module',
    scope: 'admin:compliance',
    consequential: !id.endsWith('pending'),
    fields: [],
    wire,
    missing: wire === 'wired' ? [] : ['ADMIN_OPERATOR_TOKEN'],
    detail: wire === 'wired' ? null : 'ADMIN_OPERATOR_TOKEN is missing',
  };
}

function view(snapshot: KycQueueSnapshot, over: Partial<OperatorQueuesViewProps> = {}): OperatorQueuesViewProps {
  return {
    snapshot,
    kycTool: tool('identity.kyc.pending'),
    approveTool: tool('identity.kyc.approve'),
    rejectTool: tool('identity.kyc.reject'),
    filter: '',
    tier: 'all',
    sort: 'oldest',
    now: receivedAt,
    pending: false,
    onFilter: () => undefined,
    onTier: () => undefined,
    onSort: () => undefined,
    onLimit: () => undefined,
    onRefresh: () => undefined,
    onOpenTool: () => undefined,
    ...over,
  };
}

describe('operator queue contract', () => {
  it('validates rows and refuses malformed PII-bearing data', () => {
    expect(parseKycQueueRow(row)).toEqual(row);
    expect(parseKycQueueRow({ ...row, userId: 'not-a-uuid' })).toBeNull();
    expect(parseKycQueueRow({ ...row, jurisdiction: 'Austria' })).toBeNull();
    expect(parseKycQueueRow({ ...row, status: 'approved' })).toBeNull();
    expect(parseKycQueueRow({ ...row, screeningHeld: undefined })).toBeNull();
    expect(parseKycQueueRow({ ...row, screeningHeld: true })).toEqual({ ...row, screeningHeld: true });
  });


});

describe('OperatorQueuesView honesty and accessibility', () => {


  it('flags rows held on a sanctions match and disables approval', () => {
    const html = renderToStaticMarkup(
      <OperatorQueuesView
        {...view({
          kind: 'live',
          rows: [{ ...row, screeningHeld: true }],
          rejectedRows: 0,
          requestedLimit: 50,
          receivedAt: receivedAt.toISOString(),
        })}
      />,
    );
    expect(html).toContain('held · screening match');
    expect(html).toMatch(/disabled=""[^>]*>Held on match<\/button>/);
  });

});
