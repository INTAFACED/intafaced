import { describe, expect, it } from 'vitest';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { MemoryCommandLog } from '../preferences/account.js';
import type { NoticeApprovalConsumer } from '../notices/board.js';
import { ChannelSettings, MemoryChannelSettingsStore } from './channel-settings.js';
import { ContactPolicy, MemoryContactPolicyStore, type ContactPolicyInput } from './contact-policy.js';
import { OPS_CONFIG_ACTION } from './four-eyes.js';
import { MemoryTemplateStore, MessageTemplates } from './templates.js';

/**
 * #10277: an owner-side configuration change spends only an approval for a configuration change. An approval for
 * another action (a notice or postmortem publish) with the same target, version and hash changes nothing.
 */

const ACTOR = '11111111-1111-4111-8111-111111111111';
const SECOND = '22222222-2222-4222-8222-222222222222';
const WRONG = 'notify.notice.publish';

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
  it('names the action type its approval has to carry, on every proposal', async () => {
    expect(OPS_CONFIG_ACTION).toBe('notify.config');
    const settings = new ChannelSettings(new MemoryChannelSettingsStore(), null, new MemoryCommandLog(), status as never);
    expect(await settings.proposal({ channel: 'email', enabled: false })).toMatchObject({ actionType: OPS_CONFIG_ACTION });
    const templates = new MessageTemplates(new MemoryTemplateStore(), null, new MemoryCommandLog(), null);
    expect(await templates.proposal({ key: 'login_code', subject: 'TEST {{brand}}', body: '{{code}} {{antiPhishingCode}}' })).toMatchObject(
      {
        actionType: OPS_CONFIG_ACTION,
      },
    );
    const policy = new ContactPolicy(new MemoryContactPolicyStore(), null, new MemoryCommandLog());
    expect(await policy.proposal(POLICY)).toMatchObject({ actionType: OPS_CONFIG_ACTION });
  });

  it('refuses a channel change on an approval for another action and leaves the channel as it was', async () => {
    const store = new MemoryChannelSettingsStore();
    const settings = new ChannelSettings(store, approvalsFor(WRONG), new MemoryCommandLog(), status as never);
    await expect(settings.set(ACTOR, { channel: 'email', enabled: false, ...change })).rejects.toMatchObject({
      code: 'notify.approval_spent',
    });
    expect(await store.history('email')).toEqual([]);
  });

  it('refuses a template edit on an approval for another action and saves no version', async () => {
    const store = new MemoryTemplateStore();
    const templates = new MessageTemplates(store, approvalsFor(WRONG), new MemoryCommandLog(), null);
    await expect(
      templates.set(ACTOR, { key: 'login_code', subject: 'TEST {{brand}}', body: '{{code}} {{antiPhishingCode}}', ...change }),
    ).rejects.toMatchObject({ code: 'notify.approval_spent' });
    expect(await store.history('login_code')).toEqual([]);
  });

  it('refuses a contact policy publish on an approval for another action and publishes nothing', async () => {
    const policy = new ContactPolicy(new MemoryContactPolicyStore(), approvalsFor(WRONG), new MemoryCommandLog());
    await expect(policy.publish(ACTOR, { ...POLICY, ...change })).rejects.toMatchObject({ code: 'notify.approval_spent' });
    expect(await policy.current()).toEqual({ status: 'not_published' });
  });

  it('applies a change on an approval for notify.config', async () => {
    const policy = new ContactPolicy(new MemoryContactPolicyStore(), approvalsFor(OPS_CONFIG_ACTION), new MemoryCommandLog());
    await policy.publish(ACTOR, { ...POLICY, ...change });
    expect(await policy.current()).toMatchObject({ version: 1 });
  });
});
