import { expect, it, describe } from 'vitest';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { MemoryCommandLog } from '../preferences/account.js';
import { MemoryNoticeStore, NoticeBoard, type NoticeApprovalConsumer } from './board.js';
import { ChannelSettings, MemoryChannelSettingsStore } from '../ops-config/channel-settings.js';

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

describe('NoticeBoard.publish approval actionType binding', () => {
  const outcome = (p: Promise<unknown>): Promise<string> =>
    p.then(
      () => 'applied',
      (err: { code?: string }) => err.code ?? String(err),
    );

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

  it('refuses an approval whose actionType is not notify.notice.publish and leaves the draft unpublished', async () => {
    const { board, published } = await publishWith('notify.postmortem.publish');
    expect(await outcome(published)).toBe('notify.notice_approval_spent');
    expect(await board.notices({ limit: 10 } as never)).toEqual([]);
  });
});

describe('ops-config four-eyes binds the approval to its action type', () => {
  const outcome = (p: Promise<unknown>): Promise<string> =>
    p.then(
      () => 'applied',
      (err: { code?: string }) => err.code ?? String(err),
    );

  const ACTOR = '11111111-1111-4111-8111-111111111111';
  const SECOND = '22222222-2222-4222-8222-222222222222';
  const WRONG = 'notify.notice.publish';
  const CONFIG = 'notify.config';

  const approvalsFor = (actionType: string): NoticeApprovalConsumer => ({
    async consume(input: ActionApprovalConsumeInput): Promise<ActionApproval> {
      return {
        approvalId: input.approvalId,
        actionType,
        targetService: input.targetService,
        targetId: input.targetId,
        expectedVersion: input.expectedVersion,
        payloadHash: input.payloadHash,
        requesterId: ACTOR,
        approverId: SECOND,
        policyVersion: 'v1',
        createdAt: '2026-11-23T00:00:00.000Z',
        expiresAt: '2026-11-23T23:00:00.000Z',
        status: 'CONSUMED',
        operationId: input.operationId,
      } as ActionApproval;
    },
  });

  const change = { clientRequestId: 'req-1', approvalId: 'approval-1', operationId: 'op-1' };

  const status = () =>
    (['inapp', 'email', 'push', 'sms'] as const).map((channel) => ({
      channel,
      configured: true,
      available: false,
      reason: null,
      requires: [],
      required: false,
      socket: null,
    }));

  it('refuses a channel change on an approval for another action and leaves the channel as it was', async () => {
    const store = new MemoryChannelSettingsStore();
    const settings = new ChannelSettings(store, approvalsFor(WRONG), new MemoryCommandLog(), status as never);
    expect(await outcome(settings.set(ACTOR, { channel: 'email', enabled: false, ...change }))).toBe('notify.approval_spent');
    expect(await store.history('email')).toEqual([]);
  });

  it('applies a change on an approval for notify.config', async () => {
    const store = new MemoryChannelSettingsStore();
    const settings = new ChannelSettings(store, approvalsFor(CONFIG), new MemoryCommandLog(), status as never);
    expect(await settings.set(ACTOR, { channel: 'email', enabled: false, ...change })).toMatchObject({ version: 1, effective: 'disabled' });
    expect(await store.history('email')).toMatchObject([{ enabled: false, updatedBy: ACTOR, approvalId: 'approval-1' }]);
  });
});
