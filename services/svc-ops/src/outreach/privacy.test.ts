import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import type { Context } from '@intafaced/contracts';
import { migrateOutreach } from '../db/migrate.js';
import { OutreachCrm } from './crm.js';
import { OutreachError } from './config.js';
import { createOutreachRouter } from './router.js';
import { type OutreachNotificationPort } from './notification-client.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

const founders: [string, string] = [randomUUID(), randomUUID()];
const config = {
  founders,
  initialOwnerUserId: founders[0],
  continuationTtlSeconds: 3600,
  timeZone: 'Asia/Makassar',
  businessWeekdays: [1, 2, 3, 4, 5],
  reviewHour: 9,
  reviewMinute: 15,
};
const capture = () => ({
  requestId: randomUUID(),
  continuationToken: randomBytes(32).toString('base64url'),
  contact: {
    name: 'Private prospect',
    email: 'private@example.test',
    organisationName: 'Private organisation',
    interests: ['investor' as const],
    marketingOptIn: false,
  },
});
const beginInput = (preview: Awaited<ReturnType<OutreachCrm['privacy']['preview']>>) => ({
  requestId: randomUUID(),
  canonicalContactId: preview.canonicalContactId,
  expectedCanonicalRevision: preview.canonicalRevision,
  snapshot: preview.snapshot,
  confirmedEntireCluster: true as const,
  reason: 'confirmed_privacy_request' as const,
});
const fixture = () => {
  const receipts = new Map<string, NonNullable<Awaited<ReturnType<OutreachNotificationPort['eraseSubmission']>>>>();
  const eraseSubmission = vi.fn<OutreachNotificationPort['eraseSubmission']>(async (input) => {
    const receipt = receipts.get(input.requestId) ?? { ...input, erasedCount: 1, erasedAt: new Date(TEST_NOW_MS).toISOString() };
    receipts.set(input.requestId, receipt);
    return receipt;
  });
  const port: OutreachNotificationPort = { configured: true, get: async () => null, send: vi.fn(async () => null), eraseSubmission };
  return { port, eraseSubmission, receipts };
};

describe.runIf(Boolean(process.env.TEST_DATABASE_URL))('founder-controlled cluster privacy on isolated PostgreSQL', () => {
  let db: TestDatabase, crm: OutreachCrm, notify: ReturnType<typeof fixture>;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'ops' });
    await migrateOutreach(db.sql);
  });
  beforeEach(async () => {
    await db.sql`TRUNCATE ops.crm_contacts,ops.crm_organisations,ops.crm_rate_windows,ops.crm_workflow_audit,ops.crm_erasure_intents,ops.crm_erased_requests CASCADE`;
    notify = fixture();
    crm = new OutreachCrm(db.sql, config, undefined, notify.port);
  });
  afterAll(async () => {
    await db.drop();
  });
  const saved = async () => {
    const input = capture(),
      receipt = await crm.capture(input, randomUUID());
    const opportunity = (await crm.listOpportunities({ limit: 100 })).items.find((o) => o.submissionId === receipt.submissionId)!;
    return { input, receipt, opportunity };
  };
  it('retains a restartable intent when remote erasure succeeded but its response was lost, using the same remote UUID', async () => {
    const a = await saved();
    const pending = await crm.privacy.begin(
      beginInput(await crm.privacy.preview({ canonicalContactId: a.opportunity.contactId }, founders[0])),
      founders[0],
    );
    const request = { requestId: randomUUID(), intentId: pending.intentId, expectedRevision: 1 };
    notify.eraseSubmission.mockImplementationOnce(async (input) => {
      notify.receipts.set(input.requestId, { ...input, erasedCount: 1, erasedAt: new Date(TEST_NOW_MS).toISOString() });
      return null;
    });
    const unknown = await crm.privacy.advance(request, founders[0]);
    expect(unknown).toMatchObject({ status: 'pending_notify', code: 'ops.crm.notification_erasure_unknown' });
    await expect(crm.privacy.advance(request, founders[1])).rejects.toMatchObject({ code: 'ops.crm.idempotency_conflict' });
    await expect(crm.privacy.advance({ ...request, requestId: randomUUID() }, founders[0])).rejects.toMatchObject({
      code: 'ops.crm.revision_conflict',
    });
    expect((await db.sql`SELECT count(*)::int AS count FROM ops.crm_contacts`)[0]?.count).toBe(1);
    const restarted = postgres(db.url, { max: 1 });
    try {
      const recovered = new OutreachCrm(restarted, config, undefined, notify.port);
      await expect(
        recovered.resume({ submissionId: a.receipt.submissionId, continuationToken: a.input.continuationToken }, randomUUID()),
      ).rejects.toMatchObject({ code: 'ops.crm.continuation_invalid' });
      expect((await recovered.privacy.advance(request, founders[0])).status).toBe('complete');
      expect(notify.eraseSubmission.mock.calls[0]?.[0]).toEqual(notify.eraseSubmission.mock.calls[1]?.[0]);
      expect((await recovered.privacy.status({ intentId: pending.intentId }, founders[1])).status).toBe('complete');
    } finally {
      await restarted.end();
    }
  });
  it('live founder/MFA router checks cover preview, confirmation, retries, status and retention', async () => {
    const a = await saved(),
      preview = await crm.privacy.preview({ canonicalContactId: a.opportunity.contactId }, founders[0]);
    let active = true;
    const authority = vi.fn(async () => {
      if (!active) throw new OutreachError('ops.crm.operator_forbidden');
      return founders[0];
    });
    const context: Context = {
      principal: {
        userId: founders[0],
        sub: founders[0],
        sid: randomUUID(),
        scopes: ['ops:read', 'ops:write'],
        tier: 'full',
        mfa: true,
        expiresAt: new Date(TEST_NOW_MS + 60000),
      },
      service: null,
      region: 'ID',
      requestId: randomUUID(),
    };
    const api = createOutreachRouter(crm, authority),
      caller = api.createCaller(context),
      input = beginInput(preview);
    const begun = await caller.privacyBegin(input);
    active = false;
    for (const call of [
      () => caller.privacyPreview({ canonicalContactId: a.opportunity.contactId }),
      () => caller.privacyBegin(input),
      () => caller.privacyAdvance({ requestId: randomUUID(), intentId: begun.intentId, expectedRevision: 1 }),
      () => caller.privacyStatus({ intentId: begun.intentId }),
      () => caller.privacyStatus({ canonicalContactId: a.opportunity.contactId }),
      () => caller.privacyRetentionStatus(),
    ])
      await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(api.createCaller({ ...context, principal: null }).privacyStatus({ intentId: begun.intentId })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(authority).toHaveBeenCalledTimes(7);
  });
});
