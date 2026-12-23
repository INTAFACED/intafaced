import { describe, expect, it } from 'vitest';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { MemoryCommandLog } from '../preferences/account.js';
import type { NoticeApprovalConsumer } from '../notices/board.js';
import { ChannelSettings, MemoryChannelSettingsStore } from './channel-settings.js';
import { ContactPolicy, MemoryContactPolicyStore, type ContactPolicyInput } from './contact-policy.js';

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

const POLICY: ContactPolicyInput = {
  officialDomains: ['test.example'],
  neverAskStatement: 'TEST never-ask statement',
  contactChannels: ['email', 'in_app'],
  smsCarriesLinks: false,
  phishingReport: 'TEST phishing report address',
};

describe('ops-config four-eyes binds the approval to its action type', () => {
  it('refuses a channel change on an approval for another action and leaves the channel as it was', async () => {
    const store = new MemoryChannelSettingsStore();
    const settings = new ChannelSettings(store, approvalsFor(WRONG), new MemoryCommandLog(), status as never);
    expect(await outcome(settings.set(ACTOR, { channel: 'email', enabled: false, ...change }))).toBe('notify.approval_spent');
    expect(await store.history('email')).toEqual([]);
  });

  it('applies a change on an approval for notify.config', async () => {
    const policy = new ContactPolicy(new MemoryContactPolicyStore(), approvalsFor(CONFIG), new MemoryCommandLog());
    await policy.publish(ACTOR, { ...POLICY, ...change });
    expect(await policy.current()).toMatchObject({ version: 1 });
  });
});
