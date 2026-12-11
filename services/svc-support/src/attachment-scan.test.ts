import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { MemoryAttachmentStore, type MalwareScanner, type ScanVerdict } from './attachments.js';
import { MemoryAttachmentSettingsBook } from './attachment-settings.js';
import { MemoryStaffBook } from './desk-staff.js';
import { createSupportRouter } from './router.js';
import { MemorySupportStore } from './store.js';
import { SupportService } from './support-service.js';

/**
 * SP-tickets-02 — scan state and download. A file is on record as `scanning` first, becomes `clean` or `blocked` on the
 * scanner's answer, is served only when clean, and a file the scanner could not judge is held and scanned again.
 */

const authConfig = {
  secret: 'a-support-attachment-scan-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const SESSION = '66666666-6666-4666-8666-666666666666';
const HELLO = Buffer.from('hello');
const BODY = HELLO.toString('base64');

class Scanner implements MalwareScanner {
  constructor(public verdict: ScanVerdict | 'throw') {}
  calls = 0;
  async scan(): Promise<ScanVerdict> {
    this.calls += 1;
    if (this.verdict === 'throw') throw new Error('scanner down');
    return this.verdict;
  }
}

async function ctx(userId: string, scopes: string[]): Promise<Context> {
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'none', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-scan' };
}

async function desk(verdict: ScanVerdict | 'throw' = 'clean', maxCount = 5) {
  const store = new MemorySupportStore();
  const files = new MemoryAttachmentStore();
  const scanner = new Scanner(verdict);
  const settings = new MemoryAttachmentSettingsBook();
  await settings.set({
    changes: { maxBytes: 100, allowedTypes: ['text/plain'], maxCount },
    expectedRevision: 0,
    by: 'lead-1',
    reason: 'test',
    at: '2026-10-20T14:00:00.000Z',
  });
  const staff = new MemoryStaffBook();
  const support = new SupportService(
    store,
    undefined,
    { store: files, scanner, maxBytes: null, allowedTypes: null, maxCount: null },
    staff,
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
  const router = createSupportRouter(support, undefined, undefined, support, undefined, settings);
  const as = async (userId: string, scopes: string[]) => router.createCaller(await ctx(userId, scopes));
  const customer = await as(CUSTOMER, ['support:read', 'support:write']);
  const ticket = await customer.create({ category: 'account', subject: 'Cannot sign in', body: 'Need help' });
  return { store, files, scanner, support, as, customer, ticketId: ticket.id };
}

const attach = (support: SupportService, ticketId: string, n: number, bodyBase64 = BODY) =>
  support.attach({ userId: CUSTOMER, ticketId, clientRequestId: `attach-${n}`, contentType: 'text/plain', bodyBase64 });

describe('a file the scanner could not judge', () => {
  it('does not substitute different same-length bytes on a held upload retry', async () => {
    const { support, customer, scanner, ticketId } = await desk('unknown');
    await expect(attach(support, ticketId, 1)).rejects.toMatchObject({ code: 'support.attachment_scan_unknown' });
    scanner.verdict = 'clean';
    await expect(attach(support, ticketId, 1, Buffer.from('world').toString('base64'))).rejects.toMatchObject({
      code: 'support.attachment_body_invalid',
    });
    const saved = await attach(support, ticketId, 1);
    await expect(customer.attachmentDownload({ attachmentId: saved.id })).resolves.toMatchObject({ bodyBase64: BODY });
  });
});
