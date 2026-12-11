import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { MemoryAttachmentStore, type MalwareScanner } from './attachments.js';
import { MemoryAttachmentSettingsBook } from './attachment-settings.js';
import { MemoryStaffBook } from './desk-staff.js';
import { createSupportRouter } from './router.js';
import { MemorySupportStore } from './store.js';
import { SupportService } from './support-service.js';
import { MemoryLifecycleBook } from './ticket-lifecycle.js';

/**
 * Internal notes (SP-tickets-05): a staff-only note never reaches the customer through any procedure they can call, and
 * it moves nothing they read — no reopen, no "waiting on", no first-reply stamp, no new `updatedAt`.
 */

const authConfig = {
  secret: 'a-support-internal-notes-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const AGENT = '44444444-4444-4444-8444-444444444444';
const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const SESSION = '66666666-6666-4666-8666-666666666666';
const CUSTOMER_SCOPES = ['support:read', 'support:write'];
const AGENT_SCOPES = ['support:ops', 'support:read', 'support:write'];

async function ctx(userId: string, scopes: string[]): Promise<Context> {
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'none', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-internal-notes' };
}

const clean: MalwareScanner = { scan: async () => 'clean' };

async function desk() {
  const store = new MemorySupportStore();
  const lifecycle = new MemoryLifecycleBook();
  const settings = new MemoryAttachmentSettingsBook();
  await settings.set({
    changes: { maxBytes: 100, allowedTypes: ['text/plain'], maxCount: 5 },
    expectedRevision: 0,
    by: 'lead-1',
    reason: 'test',
    at: '2026-10-29T14:00:00.000Z',
  });
  const support = new SupportService(
    store,
    undefined,
    { store: new MemoryAttachmentStore(), scanner: clean, maxBytes: null, allowedTypes: null, maxCount: null },
    new MemoryStaffBook(),
    undefined,
    null,
    undefined,
    undefined,
    [],
    undefined,
    lifecycle,
    undefined,
    settings,
    null,
    undefined,
    5,
  );
  const router = createSupportRouter(support, undefined, undefined, support, undefined, settings);
  const as = async (userId: string, scopes: string[]) => router.createCaller(await ctx(userId, scopes));
  const customer = await as(CUSTOMER, CUSTOMER_SCOPES);
  const agent = await as(AGENT, AGENT_SCOPES);
  const ticket = await customer.create({ category: 'account', subject: 'TEST cannot pay', body: 'TEST my card was declined' });
  return { store, lifecycle, support, router, as, customer, agent, ticketId: ticket.id };
}

/**
 * Every procedure a customer token reaches, split by whether it reads a request. Kept by hand so a new customer
 * procedure fails the inventory test below until someone decides which list it belongs to and reads it here.
 */
const READS_A_REQUEST = [
  'awaitingMine',
  'listMine',
  'createdByRequest',
  'ratedMine',
  'get',
  'comment',
  'listComments',
  'events',
  'close',
  'rate',
  'rating',
  'attach',
  'attachment',
  'ticketAttachments',
  'attachmentDownload',
  'myTicketProperties',
  // The customer's grant for support to read, and the reads under it (J-support-public-20 #2): times and the reader, no text.
  'grantRead',
  'readAccess',
] as const;
/**
 * A guest's link reads and replies on one request (SP-tickets-01). Its answer is the owner's own `getTicket` and
 * `listComments`, and `guest-requests.pg.test.ts` proves a staff note is not in it.
 */
const READS_BY_GUEST_LINK = ['guestThread', 'guestReply'] as const;
/**
 * Live chat (SP-chat-01): these read a chat session (its own messages), never a request or a comment, so a staff note is
 * in none of them. The request a closed chat becomes is read through `get` and `listComments` above.
 */
const READS_A_CHAT = [
  'chatAvailability',
  'chatIdentityToken',
  'chatOpen',
  'chatSend',
  'chatPoll',
  'chatClose',
  'chatContinueByEmail',
] as const;
/** These read no request and no comment: help centre, knowledge base, forms, desk settings and a guest's submission. */
const READS_NO_REQUEST = [
  'guestCreate',
  'guestVerify',
  'contactChannels',
  'attachmentLimits',
  'helpCentre',
  'helpCentreLanguage',
  'requestForms',
  'ticketFieldValues',
  'kbFeedbackPublic',
  'kbSearchClick',
  'kbAnswer',
  'kbLibrary',
  'kbSection',
  'deskPolicy',
  'kbPolicy',
  'categories',
  'officialChannels',
  'create',
  'listKb',
  'searchKb',
  'getKb',
  'kbFeedback',
  'kbRelated',
  // A complaint or bereavement report opens a request as `create` does, and answers only its acknowledgement: id, kind,
  // ticket id, reference, time and deadline (`supportSafetyAcknowledgementSchema`), never a comment (J-bank-18 #5 #6).
  'safety.complain',
  'safety.reportBereavement',
  'safety.mine',
  // A scam report answers the same acknowledgement with its case note, written by the service from the report's own
  // words, never a staff note; the money mule policy is the owner's published text (J-bank-18 #3).
  'safety.reportScam',
  'safety.mulePolicy',
] as const;

describe('internal notes', () => {
  it('the lists above are every procedure a customer token reaches', async () => {
    const { router, customer } = await desk();
    const reachable: string[] = [];
    for (const path of Object.keys((router as { _def: { procedures: Record<string, unknown> } })._def.procedures)) {
      const call = (customer as unknown as Record<string, (input: unknown) => Promise<unknown>>)[path]!;
      const refused = await call({}).then(
        () => null,
        (err: { code?: string }) => err.code,
      );
      if (refused !== 'FORBIDDEN') reachable.push(path);
    }
    expect(reachable.sort()).toEqual([...READS_A_REQUEST, ...READS_BY_GUEST_LINK, ...READS_A_CHAT, ...READS_NO_REQUEST].sort());
  });
});
