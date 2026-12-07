import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { ActionApproval, ActionApprovalConsumeInput, Context } from '@intafaced/contracts';
import {
  SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION,
  SUPPORT_CONTACT_SET_ACTION,
  SUPPORT_HELP_CENTRE_SET_ACTION,
  SUPPORT_HELP_CENTRE_TRANSLATION_SET_ACTION,
  SUPPORT_MACRO_SAVE_ACTION,
  SUPPORT_REQUEST_FIELD_DEFINE_ACTION,
  SUPPORT_REQUEST_FORM_DEFINE_ACTION,
  SUPPORT_RESPONSE_TARGETS_SAVE_ACTION,
  supportAttachmentSettingsSetPayloadHash,
  supportContactSetPayloadHash,
  supportHelpCentreSetPayloadHash,
  supportHelpCentreTranslationSetPayloadHash,
  supportMacroSavePayloadHash,
  supportRequestFieldDefinePayloadHash,
  supportRequestFormDefinePayloadHash,
  supportResponseTargetsSavePayloadHash,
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

/**
 * Dual control across every lead-only desk settings procedure:
 * contact channels, attachment settings, help centre + translations, request fields + forms,
 * response targets and shared macros.
 */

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

  it('attachment settings: refuses self-approval and wrong payload; valid approval logs approver', async () => {
    const { as, identity, attachments } = await desk();
    const lead = await as(LEAD);
    const input = { maxBytes: 1_000_000, allowedTypes: ['image/png'], maxCount: 3, expectedRevision: 0, reason: 'Set limits' };
    const hash = supportAttachmentSettingsSetPayloadHash(input);

    await expect(
      lead.setAttachmentSettings({
        ...input,
        ...identity.issue({ requesterId: LEAD, approverId: LEAD, targetId: SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION, payloadHash: hash }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: expect.stringContaining('self-approval') });

    await expect(
      lead.setAttachmentSettings({
        ...input,
        maxCount: 5,
        ...identity.issue({ requesterId: LEAD, approverId: FOUNDER, targetId: SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION, payloadHash: hash }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.consume_failed' } });

    expect(attachments.log).toEqual([]);

    const ids = identity.issue({
      requesterId: LEAD,
      approverId: FOUNDER,
      targetId: SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION,
      payloadHash: hash,
    });
    const saved = await lead.setAttachmentSettings({ ...input, ...ids });
    expect(saved).toMatchObject({ maxBytes: 1_000_000, allowedTypes: ['image/png'], maxCount: 3, revision: 1 });
    expect(attachments.log).toEqual([
      expect.objectContaining({ key: 'support.attachment_settings:r0', by: LEAD, approvedBy: FOUNDER, approvalId: ids.approvalId }),
    ]);
  });

  it('help centre and translations: refuse wrong payload and self-approval; valid approvals log approver', async () => {
    const { as, identity, helpCentre } = await desk();
    const lead = await as(LEAD);
    const hcInput = { languages: ['en'], published: true, expectedRevision: 0, reason: 'Open help centre' };
    const hcHash = supportHelpCentreSetPayloadHash(hcInput);

    await expect(
      lead.setHelpCentre({
        ...hcInput,
        ...identity.issue({ requesterId: LEAD, approverId: LEAD, targetId: SUPPORT_HELP_CENTRE_SET_ACTION, payloadHash: hcHash }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: expect.stringContaining('self-approval') });

    const hcIds = identity.issue({ requesterId: LEAD, approverId: FOUNDER, targetId: SUPPORT_HELP_CENTRE_SET_ACTION, payloadHash: hcHash });
    expect(await lead.setHelpCentre({ ...hcInput, ...hcIds })).toMatchObject({ languages: ['en'], published: true, revision: 1 });
    expect(helpCentre.log).toEqual([
      expect.objectContaining({ key: 'support.helpCentre:r0', by: LEAD, approvedBy: FOUNDER, approvalId: hcIds.approvalId }),
    ]);

    const first = (await helpCentre.listTranslations(1)).rows[0]!;
    const trInput = {
      articleId: first.articleId,
      version: first.version,
      language: first.language,
      state: 'translated' as const,
      clientRequestId: 'tr-approved-1',
      reason: 'Mark translated',
    };
    const trHash = supportHelpCentreTranslationSetPayloadHash(trInput);
    await expect(
      lead.setHelpCentreTranslation({
        ...trInput,
        state: 'missing',
        ...identity.issue({
          requesterId: LEAD,
          approverId: FOUNDER,
          targetId: SUPPORT_HELP_CENTRE_TRANSLATION_SET_ACTION,
          payloadHash: trHash,
        }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.consume_failed' } });

    const trIds = identity.issue({
      requesterId: LEAD,
      approverId: FOUNDER,
      targetId: SUPPORT_HELP_CENTRE_TRANSLATION_SET_ACTION,
      payloadHash: trHash,
    });
    expect(await lead.setHelpCentreTranslation({ ...trInput, ...trIds })).toMatchObject({ state: 'translated' });
    expect(helpCentre.translationLog).toEqual([
      expect.objectContaining({ articleId: first.articleId, approvedBy: FOUNDER, approvalId: trIds.approvalId }),
    ]);
  });

  it('request fields and forms: refuse self-approval and wrong payload; valid approvals log approver and strip approval ids', async () => {
    const { as, identity, formsStore } = await desk();
    const lead = await as(LEAD);
    const fieldInput = { id: 'device', label: 'Device', kind: 'text' as const, expectedRevision: 0, reason: 'Add device field' };
    const fieldHash = supportRequestFieldDefinePayloadHash(fieldInput);

    await expect(
      lead.defineRequestField({
        ...fieldInput,
        ...identity.issue({ requesterId: LEAD, approverId: LEAD, targetId: SUPPORT_REQUEST_FIELD_DEFINE_ACTION, payloadHash: fieldHash }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: expect.stringContaining('self-approval') });

    const fieldIds = identity.issue({
      requesterId: LEAD,
      approverId: FOUNDER,
      targetId: SUPPORT_REQUEST_FIELD_DEFINE_ACTION,
      payloadHash: fieldHash,
    });
    const field = await lead.defineRequestField({ ...fieldInput, ...fieldIds });
    expect(field).toMatchObject({ id: 'device', label: 'Device', kind: 'text', revision: 1 });
    expect('approvalId' in field).toBe(false);
    expect('operationId' in field).toBe(false);

    const formInput = {
      id: 'app-bug',
      name: 'App issue',
      fields: [{ fieldId: 'device', required: true }],
      expectedRevision: 0,
      reason: 'Add app form',
    };
    const formHash = supportRequestFormDefinePayloadHash(formInput);
    await expect(
      lead.defineRequestForm({
        ...formInput,
        name: 'Different form',
        ...identity.issue({ requesterId: LEAD, approverId: FOUNDER, targetId: SUPPORT_REQUEST_FORM_DEFINE_ACTION, payloadHash: formHash }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.consume_failed' } });

    const formIds = identity.issue({
      requesterId: LEAD,
      approverId: FOUNDER,
      targetId: SUPPORT_REQUEST_FORM_DEFINE_ACTION,
      payloadHash: formHash,
    });
    const form = await lead.defineRequestForm({ ...formInput, ...formIds });
    expect(form).toMatchObject({ id: 'app-bug', name: 'App issue', revision: 1 });
    expect('approvalId' in form).toBe(false);
    expect(formsStore.log).toEqual([
      expect.objectContaining({ kind: 'field', id: 'device', approvedBy: FOUNDER, approvalId: fieldIds.approvalId }),
      expect.objectContaining({ kind: 'form', id: 'app-bug', approvedBy: FOUNDER, approvalId: formIds.approvalId }),
    ]);
  });

  it('response targets and macros: refuse self-approval and wrong payload; valid approvals log approver', async () => {
    const { as, identity, responseTargets, macroBook } = await desk();
    const lead = await as(LEAD);
    const slaInput = { firstReplyMinutes: 30, active: true, expectedRevision: 0, reason: 'Launch SLA' };
    const slaHash = supportResponseTargetsSavePayloadHash(slaInput);

    await expect(
      lead.responseTargetsSave({
        ...slaInput,
        ...identity.issue({ requesterId: LEAD, approverId: LEAD, targetId: SUPPORT_RESPONSE_TARGETS_SAVE_ACTION, payloadHash: slaHash }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: expect.stringContaining('self-approval') });

    const slaIds = identity.issue({
      requesterId: LEAD,
      approverId: FOUNDER,
      targetId: SUPPORT_RESPONSE_TARGETS_SAVE_ACTION,
      payloadHash: slaHash,
    });
    expect(await lead.responseTargetsSave({ ...slaInput, ...slaIds })).toMatchObject({ firstReplyMinutes: 30, active: true, revision: 1 });
    expect(responseTargets.log).toEqual([
      expect.objectContaining({ key: 'support.sla_policy:r0', by: LEAD, approvedBy: FOUNDER, approvalId: slaIds.approvalId }),
    ]);

    const macroInput = {
      title: 'Greeting',
      shortcode: 'hi',
      folder: null,
      body: 'Hello about {{ticket.id}}.',
      expectedRevision: 0,
      reason: 'Add greeting macro',
    };
    const macroHash = supportMacroSavePayloadHash(macroInput);
    await expect(
      lead.macroSave({
        ...macroInput,
        body: 'Tampered body',
        ...identity.issue({ requesterId: LEAD, approverId: FOUNDER, targetId: SUPPORT_MACRO_SAVE_ACTION, payloadHash: macroHash }),
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.consume_failed' } });

    const macroIds = identity.issue({
      requesterId: LEAD,
      approverId: FOUNDER,
      targetId: SUPPORT_MACRO_SAVE_ACTION,
      payloadHash: macroHash,
    });
    const macro = await lead.macroSave({ ...macroInput, ...macroIds });
    expect(macro).toMatchObject({ title: 'Greeting', shortcode: 'hi', revision: 1 });
    expect(macroBook.log.get(`${macro.id}:1`)).toMatchObject({ approvedBy: FOUNDER, approvalId: macroIds.approvalId });
  });

  it('replays a lost reply when the same request id and actor present the consumed approval again', async () => {
    const held = new Map<string, { requestId?: string; consumerPrincipalId?: string; row: ActionApproval }>();
    const calls: ActionApprovalConsumeInput[] = [];
    const replaying: ActionApprovalConsumer = {
      async consume(cmd) {
        calls.push(cmd);
        const prior = held.get(cmd.approvalId);
        if (prior) {
          const same =
            cmd.requestId !== undefined &&
            cmd.requestId === prior.requestId &&
            (cmd.consumerPrincipalId ?? null) === (prior.consumerPrincipalId ?? null);
          if (!same) {
            const err = new Error('approval already consumed');
            (err as Error & { code: string }).code = 'action_approval.consumed';
            throw err;
          }
          return { ...prior.row, consumption: 'already_consumed_by_this_request' };
        }
        const row: ActionApproval = {
          approvalId: cmd.approvalId,
          operationId: cmd.operationId,
          actionType: cmd.targetId,
          targetService: cmd.targetService,
          targetId: cmd.targetId,
          expectedVersion: cmd.expectedVersion,
          payloadHash: cmd.payloadHash,
          requesterId: LEAD,
          approverId: FOUNDER,
          policyVersion: 'v1',
          createdAt: AT,
          expiresAt: '2026-12-03T03:10:00.000Z',
          status: 'CONSUMED',
        };
        held.set(cmd.approvalId, { requestId: cmd.requestId, consumerPrincipalId: cmd.consumerPrincipalId, row });
        return row;
      },
    };
    const { as, contact } = await desk(replaying);
    const lead = await as(LEAD);
    const cmd = {
      email: 'help@example.test',
      expectedRevision: 0,
      reason: 'Publish inbox',
      approvalId: 'apr-replay-contact',
      operationId: 'op-replay-contact',
    };
    const first = await lead.setContactChannels(cmd);
    expect(calls[0]).toMatchObject({ requestId: 'support.contact:r0', consumerPrincipalId: LEAD });
    expect(await lead.setContactChannels(cmd)).toEqual(first);
    expect(contact.log).toHaveLength(1);
  });
});
