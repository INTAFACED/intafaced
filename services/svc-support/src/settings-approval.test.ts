import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import {
  SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION,
  SUPPORT_CONTACT_SET_ACTION,
  supportContactSetPayloadHash,
} from '@intafaced/contracts/support-settings-approval';
import type { ActionApprovalConsumer } from './action-approval-consume.js';
import { MemoryAttachmentSettingsBook } from './attachment-settings.js';
import { MemoryContactBook } from './contact-channels.js';
import { DeskMacros, MemoryMacroBook } from './desk-macros.js';
import { MemoryStaffBook } from './desk-staff.js';
import { MemoryHelpCentreBook } from './help-centre.js';
import { MemoryFormsStore, RequestForms } from './request-forms.js';
import { MemoryResponseTargetBook } from './response-targets.js';
import { createSupportRouter } from './router.js';
import { MemorySupportStore } from './store.js';
import { SupportService } from './support-service.js';
import { FakeIdentityApprovals, FOUNDER } from './survey-approval.fixture.js';
import { MemorySurveyBook } from './survey-settings.js';

const authConfig = {
  secret: 'a-support-settings-approval-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const LEAD = '33333333-3333-4333-8333-333333333333';
const LEAD_2 = '44444444-4444-4444-8444-444444444444';
const AT = '2026-12-03T03:00:00.000Z';

async function ctx(userId: string, scopes = ['support:ops', 'support:read']): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: '66666666-6666-4666-8666-666666666666', scopes, tier: 'none', mfa: true },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-settings-approval' };
}

async function desk(customIdentity?: ActionApprovalConsumer) {
  const staff = new MemoryStaffBook();
  await staff.appoint({ userId: LEAD, role: 'lead', by: LEAD, at: AT });
  await staff.appoint({ userId: LEAD_2, role: 'lead', by: LEAD, at: AT });
  const attachments = new MemoryAttachmentSettingsBook();
  const support = new SupportService(
    new MemorySupportStore(),
    undefined,
    undefined,
    staff,
    undefined,
    null,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    attachments,
  );
  const responseTargets = new MemoryResponseTargetBook();
  support.useResponseTargets(responseTargets);
  const contact = new MemoryContactBook();
  const helpCentre = new MemoryHelpCentreBook();
  const formsStore = new MemoryFormsStore();
  const forms = new RequestForms(formsStore, { forms: 5, fields: 10 });
  const macroBook = new MemoryMacroBook();
  const macros = new DeskMacros(macroBook, support, 2);
  const identity = new FakeIdentityApprovals();
  const router = createSupportRouter(
    support,
    undefined,
    support,
    contact,
    attachments,
    new MemorySurveyBook(undefined, 5),
    customIdentity ?? identity,
    helpCentre,
    undefined,
    forms,
    macros,
  );
  const as = async (userId: string) => router.createCaller(await ctx(userId));
  return { as, identity, contact, attachments, helpCentre, forms, formsStore, responseTargets, macroBook };
}

describe('svc-support desk settings dual control (#6509)', () => {
  it('contact channels: refuses wrong action, wrong payload, self-approval and reuse; valid approval logs approver', async () => {
    const { as, identity, contact } = await desk();
    const lead = await as(LEAD);
    const input = { email: 'help@example.test', expectedRevision: 0, reason: 'Publish inbox' };
    const hash = supportContactSetPayloadHash(input);

    await expect(
      lead.setContactChannels({
        ...input,
        ...identity.issue({ requesterId: LEAD, approverId: FOUNDER, targetId: SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION, payloadHash: hash }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.consume_failed' } });

    await expect(
      lead.setContactChannels({
        ...input,
        email: 'other@example.test',
        ...identity.issue({ requesterId: LEAD, approverId: FOUNDER, targetId: SUPPORT_CONTACT_SET_ACTION, payloadHash: hash }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.consume_failed' } });

    await expect(
      lead.setContactChannels({
        ...input,
        ...identity.issue({ requesterId: LEAD, approverId: LEAD, targetId: SUPPORT_CONTACT_SET_ACTION, payloadHash: hash }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: expect.stringContaining('self-approval') });

    expect(contact.log).toEqual([]);

    const ids = identity.issue({ requesterId: LEAD, approverId: FOUNDER, targetId: SUPPORT_CONTACT_SET_ACTION, payloadHash: hash });
    const saved = await lead.setContactChannels({ ...input, ...ids });
    expect(saved).toMatchObject({ email: 'help@example.test', revision: 1 });
    expect(contact.log).toEqual([
      expect.objectContaining({ key: 'support.contact:r0', by: LEAD, approvedBy: FOUNDER, approvalId: ids.approvalId }),
    ]);

    await expect(
      (await as(LEAD_2)).setContactChannels({ email: 'second@example.test', expectedRevision: 1, reason: 'Reuse', ...ids }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
});
