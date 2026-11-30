import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ok, refused } from '@/lib/trade-ops/outcome';
import type { ActionApproval } from '@intafaced/contracts';
import { ApprovalsQueue, PendingListView } from './approvals-queue';

const AS_OF = '2026-11-09T10:00:00.000Z';
const noop = () => {};
// The space the pending list holds in every state, so its landing never moves the money form below it.
const reserved = (html: string) => html.match(/data-approvals-pending="([a-z]+)" class="([^"]*)"/);

describe('Approvals queue: the pending list never moves the approve form (#7538)', () => {
  it('server-renders the list as a loading state in its fixed space, above the form', () => {
    const html = renderToStaticMarkup(<ApprovalsQueue sessionUserId="op-1" />);
    const r = reserved(html);
    expect(r?.[1]).toBe('loading');
    expect(r?.[2]).toContain('h-72');
    expect(html).toContain('Loading the approvals waiting for you');
    expect(html.indexOf('data-approvals-pending')).toBeLessThan(html.indexOf('Approval id'));
  });

  it('holds the same space once the list lands, refused or full', () => {
    const approval: ActionApproval = {
      approvalId: 'apr-1',
      actionType: 'ledger.freeze',
      targetService: 'svc-ledger',
      targetId: 'posting_freeze',
      expectedVersion: '1',
      payloadHash: `sha256:${'a'.repeat(64)}`,
      requesterId: 'op-2',
      approverId: null,
      policyVersion: 'v1',
      createdAt: AS_OF,
      expiresAt: AS_OF,
      status: 'PENDING',
      operationId: 'op-1',
    };
    const loaded = renderToStaticMarkup(
      <PendingListView out={ok({ approvals: [approval], pageFull: true }, AS_OF)} busy={false} onLoad={noop} onPick={noop} />,
    );
    const failed = renderToStaticMarkup(
      <PendingListView out={refused('action_approval.not_found', 'TEST', 404, null, AS_OF)} busy={false} onLoad={noop} onPick={noop} />,
    );
    const loading = renderToStaticMarkup(<PendingListView out={null} busy onLoad={noop} onPick={noop} />);
    expect(reserved(loaded)?.[1]).toBe('ready');
    expect(reserved(failed)?.[1]).toBe('refused');
    expect(loaded).toContain('Approvals waiting for this operator');
    expect(loaded).toContain('Only the first 50 are listed');
    for (const html of [loaded, failed]) expect(reserved(html)?.[2]).toBe(reserved(loading)?.[2]);
  });
});
