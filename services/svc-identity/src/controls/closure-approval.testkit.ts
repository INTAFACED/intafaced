import type { Sql } from 'postgres';
import type { AccountCloseReasonCode } from '@intafaced/contracts';
import { ActionApprovalService } from '../auth/action-approval-service.js';
import { SqlActionApprovalStore } from '../auth/action-approval-store.js';
import { IDENTITY_CLOSE_ACTION_TYPE, IDENTITY_REOPEN_ACTION_TYPE } from '../auth/action-approval-audience.js';
import { identityClosurePayloadHash } from './founder-controls.js';

export async function approvedClosure(
  sql: Sql,
  input: {
    requesterId: string;
    approverId: string;
    userId: string;
    action: 'close' | 'reopen';
    reasonCode?: AccountCloseReasonCode;
    reason: string;
    expectedVersion: string;
    graceDays?: number;
  },
): Promise<string> {
  const approvals = new ActionApprovalService(new SqlActionApprovalStore(sql), { ttlSeconds: 600 });
  const payloadHash = identityClosurePayloadHash(input);
  const pending = await approvals.propose(input.requesterId, {
    actionType: input.action === 'close' ? IDENTITY_CLOSE_ACTION_TYPE : IDENTITY_REOPEN_ACTION_TYPE,
    targetService: 'svc-identity',
    targetId: input.userId,
    expectedVersion: input.expectedVersion,
    payloadHash,
    policyVersion: 'v1',
  });
  return (await approvals.approve(input.approverId, pending.approvalId, payloadHash)).approvalId;
}
