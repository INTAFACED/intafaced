import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { createTestDatabase, transaction, type TestDatabase } from '@intafaced/db';
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import type { Context, GuestNotificationReceipt } from '@intafaced/contracts';
import { migrateOutreach } from '../db/migrate.js';
import { OutreachCrm } from './crm.js';
import { OutreachError } from './config.js';
import { createOutreachRouter } from './router.js';
import { OutreachNotificationWorker } from './notification-worker.js';
import { OutreachNotificationError, type OutreachNotificationPort } from './notification-client.js';
import { privacyReadLock, withPrivacySnapshot } from './privacy.js';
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
const questionnaire = {
  audience: 'investor' as const,
  version: 1 as const,
  answers: {
    investorType: 'individual' as const,
    participation: 'direct' as const,
    decisionRole: 'decision_maker' as const,
    indicativeContribution: { status: 'undecided' as const },
    timing: 'undecided' as const,
  },
};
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
    const [row] = await db.sql<
      { contact_id: string }[]
    >`SELECT contact_id FROM ops.crm_opportunities WHERE submission_id=${receipt.submissionId}`;
    const opportunity = { contactId: row!.contact_id };
    return { input, receipt, opportunity };
  };
  it('releases a failed consistent read before an exclusive privacy operation', async () => {
    await expect(
      withPrivacySnapshot(db.sql, async (tx) => {
        await tx`SELECT id FROM ops.crm_contacts`;
        throw new Error('fixture.read_failed');
      }),
    ).rejects.toThrow('fixture.read_failed');
    const [lock] = await db.sql`SELECT pg_try_advisory_xact_lock(hashtext('ops.crm.privacy')) AS acquired`;
    expect(lock?.acquired).toBe(true);
    const original = await saved();
    expect(await crm.privacy.preview({ canonicalContactId: original.opportunity.contactId }, founders[0])).toMatchObject({
      canonicalContactId: original.opportunity.contactId,
    });
  });
  const finish = async (intent: Awaited<ReturnType<OutreachCrm['privacy']['begin']>>) => {
    let current = intent;
    for (let count = 0; current.status !== 'complete' && count < 10; count++)
      current = await crm.privacy.advance(
        { requestId: randomUUID(), intentId: current.intentId, expectedRevision: current.revision },
        founders[0],
      );
    return current;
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
  it('unavailable, wrong-bound receipts and notify in-flight outcomes retain originals and stop new dispatch', async () => {
    const a = await saved();
    const pending = await crm.privacy.begin(
      beginInput(await crm.privacy.preview({ canonicalContactId: a.opportunity.contactId }, founders[0])),
      founders[0],
    );
    const request = { requestId: randomUUID(), intentId: pending.intentId, expectedRevision: 1 };
    Object.defineProperty(notify.port, 'configured', { value: false });
    expect((await crm.privacy.advance(request, founders[0])).code).toBe('ops.crm.notification_unconfigured');
    Object.defineProperty(notify.port, 'configured', { value: true });
    expect(await new OutreachNotificationWorker(db.sql, notify.port).runOnce()).toBe(false);
    expect(notify.port.send).not.toHaveBeenCalled();
    await expect(db.sql`SELECT ops.crm_apply_erasure(${pending.intentId}::uuid)`).rejects.toMatchObject({
      message: 'ops.crm.erasure_evidence_missing',
    });
    await expect(db.sql`DELETE FROM ops.crm_outbox`).rejects.toMatchObject({ message: 'ops.crm.erasure_required' });
    await expect(db.sql`DELETE FROM ops.crm_submissions`).rejects.toMatchObject({ message: 'ops.crm.erasure_required' });
    notify.eraseSubmission.mockResolvedValueOnce({
      requestId: randomUUID(),
      submissionId: a.receipt.submissionId,
      erasedCount: 1,
      erasedAt: new Date(TEST_NOW_MS).toISOString(),
    });
    expect((await crm.privacy.advance(request, founders[0])).code).toBe('ops.crm.notification_erasure_unknown');
    notify.eraseSubmission.mockRejectedValueOnce(new OutreachNotificationError('guest.delivery_in_progress'));
    expect((await crm.privacy.advance(request, founders[0])).code).toBe('ops.crm.notification_in_flight');
    expect((await db.sql`SELECT count(*)::int AS count FROM ops.crm_submissions`)[0]?.count).toBe(1);
    expect((await crm.privacy.advance(request, founders[0])).status).toBe('complete');
  });
  it('a claimed worker blocks erase completion until its actual bounded ingress finishes', async () => {
    const a = await saved();
    let release: (value: GuestNotificationReceipt | null) => void = () => {};
    let entered: () => void = () => {};
    const started = new Promise<void>((r) => {
      entered = r;
    });
    notify.port.send = vi.fn<OutreachNotificationPort['send']>(() => {
      entered();
      return new Promise((r) => {
        release = r;
      });
    });
    const running = new OutreachNotificationWorker(db.sql, notify.port).runOnce();
    await started;
    const pending = await crm.privacy.begin(
      beginInput(await crm.privacy.preview({ canonicalContactId: a.opportunity.contactId }, founders[0])),
      founders[0],
    );
    const request = { requestId: randomUUID(), intentId: pending.intentId, expectedRevision: 1 };
    expect((await crm.privacy.advance(request, founders[0])).code).toBe('ops.crm.notification_in_flight');
    expect(notify.eraseSubmission).not.toHaveBeenCalled();
    release(null);
    await running;
    expect((await crm.privacy.advance(request, founders[0])).status).toBe('complete');
  });
  it('a crashed expired lease can reconcile notify erasure, and a delayed worker cannot resurrect local rows', async () => {
    const a = await saved();
    let release: (value: GuestNotificationReceipt | null) => void = () => {};
    let entered: () => void = () => {};
    const started = new Promise<void>((r) => {
      entered = r;
    });
    notify.port.send = vi.fn<OutreachNotificationPort['send']>(() => {
      entered();
      return new Promise((r) => {
        release = r;
      });
    });
    const running = new OutreachNotificationWorker(db.sql, notify.port).runOnce();
    await started;
    await db.sql`UPDATE ops.crm_outbox SET lease_until=clock_timestamp()-interval '1 second'`;
    const pending = await crm.privacy.begin(
      beginInput(await crm.privacy.preview({ canonicalContactId: a.opportunity.contactId }, founders[0])),
      founders[0],
    );
    expect((await finish(pending)).status).toBe('complete');
    release(null);
    await running;
    expect((await db.sql`SELECT count(*)::int AS count FROM ops.crm_outbox`)[0]?.count).toBe(0);
    await expect(crm.capture(a.input, randomUUID())).rejects.toMatchObject({ code: 'ops.crm.continuation_invalid' });
  });
  it('a queued message can only go through erasure, and erasure completes', async () => {
    const a = await saved();
    await expect(db.sql`DELETE FROM ops.crm_outbox`).rejects.toMatchObject({ message: 'ops.crm.erasure_required' });
    const preview = await crm.privacy.preview({ canonicalContactId: a.opportunity.contactId }, founders[0]);
    expect((await finish(await crm.privacy.begin(beginInput(preview), founders[0]))).status).toBe('complete');
  });
  it('a preparation waiting behind an actual answer observes the committed revision and requires a fresh preview', async () => {
    const a = await saved();
    const preview = await crm.privacy.preview({ canonicalContactId: a.opportunity.contactId }, founders[0]);
    let unlock: () => void = () => {},
      entered: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = transaction(
      db.sql,
      async (tx) => {
        await privacyReadLock(tx);
        await tx`SELECT id FROM ops.crm_submissions WHERE id=${a.receipt.submissionId} FOR UPDATE`;
        entered();
        await new Promise<void>((resolve) => {
          unlock = resolve;
        });
      },
      { isolation: 'read committed' },
    );
    await ready;
    const answering = crm.answer(
      {
        requestId: randomUUID(),
        submissionId: a.receipt.submissionId,
        continuationToken: a.input.continuationToken,
        expectedRevision: 1,
        questionnaire,
      },
      randomUUID(),
    );
    try {
      await vi.waitFor(
        async () => {
          const blocked =
            await db.sql`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT * FROM ops.crm_submissions%'`;
          expect(blocked.length, 'actual answer row-lock barrier').toBeGreaterThan(0);
        },
        { timeout: 20_000, interval: 10 },
      );
    } catch (error) {
      unlock();
      await held;
      await answering;
      throw error;
    }
    const preparing = crm.privacy.begin(beginInput(preview), founders[0]);
    const refusal = expect(preparing).rejects.toMatchObject({ code: 'ops.crm.revision_conflict' });
    unlock();
    await held;
    await answering;
    await refusal;
    expect((await db.sql`SELECT count(*)::int AS count FROM ops.crm_erasure_intents`)[0]?.count).toBe(0);
    expect(
      (await crm.resume({ submissionId: a.receipt.submissionId, continuationToken: a.input.continuationToken }, randomUUID())).revision,
    ).toBe(2);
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
