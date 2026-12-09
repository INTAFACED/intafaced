import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIdentityApprovalClient } from './action-approval-consume.js';

const CONSUME_INPUT = {
  approvalId: 'appr-1',
  operationId: 'op-1',
  payloadHash: 'sha256:abc',
  targetService: 'svc-p2p',
  targetId: 'p2p.method_register',
  expectedVersion: '1',
} as const;

const CONSUMED = {
  ...CONSUME_INPUT,
  actionType: 'p2p.method_register',
  requesterId: 'requester',
  approverId: 'approver',
  policyVersion: 'v1',
  createdAt: '2026-09-09T12:00:00.000Z',
  expiresAt: '2026-09-09T12:10:00.000Z',
  status: 'CONSUMED' as const,
};

describe('p2p action-approval consume', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('unwraps tRPC result.data.json from identity consume', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ result: { data: { json: CONSUMED } } }), { status: 200 })),
    );
    const client = createIdentityApprovalClient('http://identity.example', 'p2p-internal-secret-at-least-32-chars', undefined);
    await expect(client.consume(CONSUME_INPUT)).resolves.toMatchObject({
      approvalId: 'appr-1',
      status: 'CONSUMED',
      approverId: 'approver',
    });
  });

  it('refuses a reply that is not the approval asked for', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ result: { data: { ...CONSUMED, approvalId: 'appr-OTHER' } } }), { status: 200 })),
    );
    const client = createIdentityApprovalClient('http://identity.example', 'p2p-internal-secret-at-least-32-chars', undefined);
    await expect(client.consume(CONSUME_INPUT)).rejects.toMatchObject({ code: 'action_approval.consume_failed' });
  });
});
