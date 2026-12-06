import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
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
import { MemorySurveyBook } from './survey-settings.js';
import { FakeIdentityApprovals } from './survey-approval.fixture.js';

/**
 * Every lead-only desk settings procedure in svc-support requires a second-person
 * identity action approval until `support:admin` exists: one staff lead alone is refused
 * with `action_approval.missing` and writes nothing.
 */

const authConfig = {
  secret: 'a-support-settings-approval-required-test-secret',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const LEAD = '33333333-3333-4333-8333-333333333333';
const AT = '2026-12-03T03:00:00.000Z';

async function leadCtx(): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId: LEAD, sessionId: '66666666-6666-4666-8666-666666666666', scopes: ['support:ops', 'support:read'], tier: 'none', mfa: true },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-settings' };
}

async function desk() {
  const staff = new MemoryStaffBook();
  await staff.appoint({ userId: LEAD, role: 'lead', by: LEAD, at: AT });
  const support = new SupportService(new MemorySupportStore(), undefined, undefined, staff);
  const responseTargets = new MemoryResponseTargetBook();
  support.useResponseTargets(responseTargets);
  const contact = new MemoryContactBook();
  const attachments = new MemoryAttachmentSettingsBook();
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
    identity,
    helpCentre,
    undefined,
    forms,
    macros,
  );
  const lead = router.createCaller(await leadCtx());
  return { lead, contact, attachments, helpCentre, forms, formsStore, responseTargets, macroBook };
}

describe('desk settings require a second-person approval (#6509)', () => {
  it('setContactChannels refuses one lead alone and writes nothing', async () => {
    const { lead, contact } = await desk();
    await expect(
      lead.setContactChannels({ email: 'help@example.test', expectedRevision: 0, reason: 'Publish inbox' }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.missing' } });
    expect((await contact.get()).revision).toBe(0);
    expect(contact.log).toEqual([]);
  });

  it('setAttachmentSettings refuses one lead alone and writes nothing', async () => {
    const { lead, attachments } = await desk();
    await expect(lead.setAttachmentSettings({ maxBytes: 1_000_000, expectedRevision: 0, reason: 'Set size limit' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      cause: { code: 'action_approval.missing' },
    });
    expect((await attachments.get()).revision).toBe(0);
    expect(attachments.log).toEqual([]);
  });

  it('setHelpCentre refuses one lead alone and writes nothing', async () => {
    const { lead, helpCentre } = await desk();
    await expect(lead.setHelpCentre({ published: true, expectedRevision: 0, reason: 'Open help centre' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      cause: { code: 'action_approval.missing' },
    });
    expect((await helpCentre.get()).revision).toBe(0);
    expect(helpCentre.log).toEqual([]);
  });

  it('setHelpCentreTranslation refuses one lead alone and writes nothing', async () => {
    const { lead, helpCentre } = await desk();
    await helpCentre.set({ changes: { languages: ['en'] }, expectedRevision: 0, by: LEAD, reason: 'Seed language', at: AT });
    const list = await helpCentre.listTranslations(1);
    const first = list.rows[0]!;
    await expect(
      lead.setHelpCentreTranslation({
        articleId: first.articleId,
        version: first.version,
        language: first.language,
        state: 'translated',
        clientRequestId: 'tr-lead-only-1',
        reason: 'Mark translated',
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.missing' } });
    expect(helpCentre.translationLog).toEqual([]);
  });

  it('defineRequestField refuses one lead alone and writes nothing', async () => {
    const { lead, formsStore } = await desk();
    await expect(
      lead.defineRequestField({ id: 'device', label: 'Device', kind: 'text', expectedRevision: 0, reason: 'Add field' }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.missing' } });
    expect(formsStore.log).toEqual([]);
  });

  it('defineRequestForm refuses one lead alone and writes nothing', async () => {
    const { lead, forms, formsStore } = await desk();
    await forms.defineField({ id: 'device', label: 'Device', kind: 'text', expectedRevision: 0, reason: 'Seed field' }, LEAD);
    const before = formsStore.log.length;
    await expect(
      lead.defineRequestForm({
        id: 'app-bug',
        name: 'App issue',
        fields: [{ fieldId: 'device', required: true }],
        expectedRevision: 0,
        reason: 'Add form',
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.missing' } });
    expect(formsStore.log).toHaveLength(before);
  });

  it('responseTargetsSave refuses one lead alone and writes nothing', async () => {
    const { lead, responseTargets } = await desk();
    await expect(
      lead.responseTargetsSave({ firstReplyMinutes: 30, active: true, expectedRevision: 0, reason: 'Set target' }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.missing' } });
    expect((await responseTargets.policy()).revision).toBe(0);
    expect(responseTargets.log).toEqual([]);
  });

  it('macroSave refuses one lead alone and writes nothing', async () => {
    const { lead, macroBook } = await desk();
    await expect(
      lead.macroSave({
        title: 'Greeting',
        shortcode: 'hi',
        folder: null,
        body: 'Hello about {{ticket.id}}.',
        expectedRevision: 0,
        reason: 'Add macro',
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'action_approval.missing' } });
    expect(await macroBook.list()).toEqual([]);
  });
});
