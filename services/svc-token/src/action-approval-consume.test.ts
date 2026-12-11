import { describe, expect, it } from 'vitest';
import { actionApprovalSchema } from '@intafaced/contracts';
import { assertFounderAudienceAttestation, consumeTokenApproval, type ActionApprovalConsumer } from './action-approval-consume.js';



const approvalCmd = { approvalId: 'appr-1', operationId: 'op-1' };

function echoingApproval(actionType: string, mutate: (row: Record<string, unknown>) => void = () => {}): ActionApprovalConsumer {
  return {
    async consume(input) {
      const row: Record<string, unknown> = {
        ...input,
        actionType,
        requesterId: 'founder-a',
        approverId: 'founder-b',
        policyVersion: 'v1',
        createdAt: '2026-09-09T12:00:00.000Z',
        expiresAt: '2026-09-09T12:10:00.000Z',
        status: 'CONSUMED',
        approverIsFounder: true,
        requesterIsFounder: true,
      };
      mutate(row);
      return actionApprovalSchema.parse(row);
    },
  };
}

describe('founder attestation at token consume', () => {
  it('refuses a founder action when identity sends no attestation', async () => {
    await expect(
      consumeTokenApproval(
        echoingApproval('token.revenue.distribute', (row) => {
          delete row.approverIsFounder;
          delete row.requesterIsFounder;
        }),
        approvalCmd,
        'token.revenue.distribute',
        { windowId: 'w1' },
        'w1',
      ),
    ).rejects.toMatchObject({ code: 'action_approval.not_founders' });
  });

  it('refuses a forged or mismatched founder attestation', async () => {
    const refuse = (mutate: (row: Record<string, unknown>) => void) =>
      expect(
        consumeTokenApproval(echoingApproval('token.buyback.record', mutate), approvalCmd, 'token.buyback.record', { runId: 'r1' }, 'r1'),
      ).rejects.toMatchObject({ code: 'action_approval.not_founders' });
    await refuse((row) => {
      row.approverIsFounder = false;
    });
    await refuse((row) => {
      row.requesterId = 'founder-b';
    });
    await refuse((row) => {
      row.targetService = 'svc-pay';
    });
    await refuse((row) => {
      row.actionType = 'token.other';
    });
  });

  it('accepts a distinct founder pair', async () => {
    await expect(
      consumeTokenApproval(echoingApproval('token.revenue.distribute'), approvalCmd, 'token.revenue.distribute', { windowId: 'w1' }, 'w1'),
    ).resolves.toMatchObject({ approverId: 'founder-b', approverIsFounder: true, requesterIsFounder: true });
  });

  it('leaves protective verbs working without an attestation', () => {
    const brakes = [
      { actionType: 'matching.halt', targetService: 'svc-matching', targetId: 'halt:BTC-USDT' },
      { actionType: 'matching.halt_all', targetService: 'svc-matching', targetId: 'halt_all' },
      { actionType: 'matching.reduce_only', targetService: 'svc-matching', targetId: 'reduce_only:BTC-USDT' },
      { actionType: 'matching.post_only', targetService: 'svc-matching', targetId: 'post_only:BTC-USDT' },
      { actionType: 'ledger.freeze', targetService: 'svc-ledger', targetId: 'posting_freeze' },
    ] as const;
    for (const subject of brakes) {
      const row = actionApprovalSchema.parse({
        approvalId: 'appr-1',
        operationId: 'op-1',
        ...subject,
        expectedVersion: '1',
        payloadHash: 'sha256:abc',
        requesterId: 'ops-a',
        approverId: 'ops-a',
        policyVersion: 'v1',
        createdAt: '2026-09-09T12:00:00.000Z',
        expiresAt: '2026-09-09T12:10:00.000Z',
        status: 'CONSUMED',
      });
      expect(() => assertFounderAudienceAttestation(row, subject)).not.toThrow();
    }
  });
});
