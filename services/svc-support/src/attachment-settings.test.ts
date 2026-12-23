import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { MemoryAttachmentStore, MemoryMalwareScanner } from './attachments.js';
import { MemoryAttachmentSettingsBook } from './attachment-settings.js';
import { MemoryStaffBook } from './desk-staff.js';
import { openLocalTestAttachments, withTestLimits } from './local-test-attachments.js';
import { createSupportRouter } from './router.js';
import { MemorySupportStore } from './store.js';
import { SupportError, SupportService } from './support-service.js';
import { founderApproves, withApprovalIds } from './survey-approval.fixture.js';

const authConfig = {
  secret: 'a-support-attachment-settings-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const LEAD = '33333333-3333-4333-8333-333333333333';
const AGENT = '44444444-4444-4444-8444-444444444444';
const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const SESSION = '66666666-6666-4666-8666-666666666666';
const BODY = Buffer.from('hello').toString('base64');

async function ctx(userId: string | null, scopes: string[]): Promise<Context> {
  if (userId === null) return { principal: null, service: null, region: 'DE', requestId: 'req-attach' };
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'none', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-attach' };
}

async function desk(deployment: { store?: boolean; scanner?: boolean } = { store: true, scanner: true }) {
  const settings = new MemoryAttachmentSettingsBook();
  const files = new MemoryAttachmentStore();
  const support = new SupportService(
    new MemorySupportStore(),
    undefined,
    {
      store: deployment.store ? files : null,
      scanner: deployment.scanner ? new MemoryMalwareScanner('clean') : null,
      maxBytes: null,
      allowedTypes: null,
      maxCount: null,
    },
    new MemoryStaffBook(),
    undefined,
    null,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    settings,
  );
  const router = createSupportRouter(support, undefined, support, undefined, settings, undefined, founderApproves());
  const as = async (userId: string | null, scopes = ['support:ops', 'support:read', 'support:write']) =>
    withApprovalIds(router.createCaller(await ctx(userId, scopes)));
  const lead = await as(LEAD);
  await lead.staffAppoint({ userId: LEAD, role: 'lead', idempotencyKey: 'appoint-lead-1' });
  await lead.staffAppoint({ userId: AGENT, role: 'agent', idempotencyKey: 'appoint-agent-1' });
  const customer = await as(CUSTOMER, ['support:read', 'support:write']);
  const ticket = await customer.create({ category: 'account', subject: 'Cannot sign in', body: 'Need help' });
  return { settings, files, support, as, lead, customer, ticketId: ticket.id };
}

const reason = { reason: 'Owner set the attachment limits' };
const attach = (support: SupportService, ticketId: string, n: number, contentType = 'text/plain', bodyBase64 = BODY) =>
  support.attach({ userId: CUSTOMER, ticketId, clientRequestId: `attach-${n}`, contentType, bodyBase64 });

async function refusal(run: Promise<unknown>): Promise<SupportError> {
  try {
    await run;
  } catch (err) {
    if (err instanceof SupportError) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('attachment limits', () => {
  // Catches: the beta refusing every file because nobody set its limits, or a TEST limit standing in for a limit the desk set; the types allow null limits and no other case reads a test stack's.
  it('#15409: a test stack’s TEST limits stand until the desk sets its own, and production refuses them', async () => {
    const profile = { maxBytes: 10, allowedTypes: ['image/png'], maxCount: 5 };
    const boot = { store: 'local-test-memory', scanner: 'local-test-eicar', limits: JSON.stringify(profile) };
    const book = new MemoryAttachmentSettingsBook();
    const read = withTestLimits(book, openLocalTestAttachments({ ...boot, appEnv: 'test' }).limits);
    expect(await read.get()).toMatchObject({ ...profile, revision: 0 });
    await read.set({ changes: { maxBytes: 4 }, expectedRevision: 0, by: LEAD, reason: 'smaller', at: '2026-12-13T00:00:00.000Z' });
    expect(await read.get()).toMatchObject({ ...profile, maxBytes: 4, revision: 1 });
    expect(() => openLocalTestAttachments({ ...boot, appEnv: 'production' })).toThrow('support.attachment_adapter_refused');
    expect(() => openLocalTestAttachments({ ...boot, appEnv: 'test', limits: '{}' })).toThrow('must name maxBytes');
  });

  it('only a staff lead on a support session may set a limit', async () => {
    const { settings, as } = await desk();
    const input = { ...reason, expectedRevision: 0, maxBytes: 100 };
    await expect((await as(AGENT)).setAttachmentSettings(input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect((await as(CUSTOMER)).setAttachmentSettings(input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect((await as(LEAD, ['support:read'])).setAttachmentSettings(input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect((await as(null)).setAttachmentSettings(input)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await settings.get()).toMatchObject({ maxBytes: null, revision: 0 });
  });
});

describe('attach against the owner limits', () => {
  it('applies the size and type the owner set, and a raised limit takes effect on the next attach', async () => {
    const { support, lead, ticketId } = await desk();
    await lead.setAttachmentSettings({ ...reason, expectedRevision: 0, maxBytes: 3, allowedTypes: ['text/plain'], maxCount: 5 });
    expect(await refusal(attach(support, ticketId, 1))).toMatchObject({ code: 'support.attachment_too_large' });
    expect(await refusal(attach(support, ticketId, 2, 'image/png', Buffer.from('hi').toString('base64')))).toMatchObject({
      code: 'support.attachment_type_refused',
    });
    await lead.setAttachmentSettings({ ...reason, expectedRevision: 1, maxBytes: 5 });
    expect(await attach(support, ticketId, 3)).toMatchObject({ byteLength: 5 });
  });
});
