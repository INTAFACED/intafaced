import { expect, it } from 'vitest';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { MemoryCommandLog } from '../preferences/account.js';
import { MemoryNoticeStore, NoticeBoard, type NoticeApprovalConsumer } from './board.js';

const AUTHOR = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const approvedBy = (approverId: string): NoticeApprovalConsumer => ({
  async consume(input: ActionApprovalConsumeInput): Promise<ActionApproval> {
    return {
      ...input,
      actionType: 'notify.notice.publish',
      requesterId: AUTHOR === approverId ? OTHER : AUTHOR,
      approverId,
      policyVersion: 'v1',
      createdAt: '2026-11-23T00:00:00.000Z',
      expiresAt: '2026-11-23T23:00:00.000Z',
      status: 'CONSUMED',
    } as ActionApproval;
  },
});

async function publishApprovedBy(approverId: string) {
  const board = new NoticeBoard(new MemoryNoticeStore(), approvedBy(approverId), new MemoryCommandLog());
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

// Catches: a member of staff publishing a notice to every customer on their own approval; `fourEyesRefused` is plain code, and the board's other test only sends a second person's approval.
it('a public notice goes out only on another person’s approval, never on its publisher’s own', async () => {
  const own = await publishApprovedBy(AUTHOR);
  await expect(own.published).rejects.toMatchObject({ code: 'notify.notice_publish_same_operator' });
  expect(await own.board.notices({ limit: 10 } as never)).toEqual([]);

  const second = await publishApprovedBy(OTHER);
  await expect(second.published).resolves.toMatchObject({ status: 'published' });
  expect(await second.board.notices({ limit: 10 } as never)).toHaveLength(1);
});
