import { describe, expect, it } from 'vitest';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { MemoryCommandLog } from '../preferences/account.js';
import { MemoryNoticeStore, NoticeBoard, type NoticeApprovalConsumer } from './board.js';

/** The refusal code a call ends with, or 'applied' when it went through. */
const outcome = (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'applied',
    (err: { code?: string }) => err.code ?? String(err),
  );

/** An approval spent to publish a notice has to be an approval to publish a notice, not any action with the same binding. */

const AUTHOR = '11111111-1111-4111-8111-111111111111';
const APPROVER = '22222222-2222-4222-8222-222222222222';

const approvalsFor = (actionType: string): NoticeApprovalConsumer => ({
  async consume(input: ActionApprovalConsumeInput): Promise<ActionApproval> {
    return {
      approvalId: input.approvalId,
      actionType,
      targetService: input.targetService,
      targetId: input.targetId,
      expectedVersion: input.expectedVersion,
      payloadHash: input.payloadHash,
      requesterId: AUTHOR,
      approverId: APPROVER,
      policyVersion: 'v1',
      createdAt: '2026-11-23T00:00:00.000Z',
      expiresAt: '2026-11-23T23:00:00.000Z',
      status: 'CONSUMED',
      operationId: input.operationId,
    } as ActionApproval;
  },
});

async function publishWith(actionType: string) {
  const board = new NoticeBoard(new MemoryNoticeStore(), approvalsFor(actionType), new MemoryCommandLog());
  const draft = await board.draft(AUTHOR, {
    kind: 'announcement',
    title: 'TEST announcement',
    body: 'TEST body',
    clientRequestId: 'draft-1',
  } as never);
  const published = board.publish(AUTHOR, {
    id: draft.id,
    clientRequestId: 'pub-1',
    approvalId: 'appr-1',
    operationId: 'op-1',
  } as never);
  return { board, published };
}

describe('NoticeBoard.publish approval actionType binding', () => {
  it('refuses an approval whose actionType is not notify.notice.publish and leaves the draft unpublished', async () => {
    const { board, published } = await publishWith('notify.postmortem.publish');
    expect(await outcome(published)).toBe('notify.notice_approval_spent');
    expect(await board.notices({ limit: 10 } as never)).toEqual([]);
  });

  it('publishes on an approval for notify.notice.publish', async () => {
    const { board, published } = await publishWith('notify.notice.publish');
    await expect(published).resolves.toMatchObject({ status: 'published', title: 'TEST announcement' });
    expect(await board.notices({ limit: 10 } as never)).toHaveLength(1);
  });
});
