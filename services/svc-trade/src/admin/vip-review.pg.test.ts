import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseFeeScheduleJson, type OwnerFeeSchedule } from '../spot/fee-schedule.js';
import { VipApplicationStore } from '../spot/vip-applications.js';
import { principalFor } from '../spot/testing.js';
import { ALICE, openTradeDatabase } from '../spot/__tests__/saga-trade-fixture.js';
import { MemoryApprovalBook, payloadHash } from './common.js';
import { VIP_REVIEW_ACTION, VipReviewAdmin, vipReviewPayload, type VipDecision } from './vip-review.js';

const KEY = Buffer.alloc(32, 7);
const PDF = Buffer.from('%PDF-1.7 TEST proof of status, never a real statement');
const OP = '33333333-3333-4333-8333-333333333333';
const APPROVER = '44444444-4444-4444-8444-444444444444';
const writer = () => principalFor(OP, ['admin:read', 'admin:write', 'admin:compliance']);
const REASON = 'TEST statement checked against the venue';

const schedule = (trial: unknown): OwnerFeeSchedule =>
  parseFeeScheduleJson(
    JSON.stringify({
      published: true,
      version: 'test-vip-review',
      defaultPairGroup: 'g',
      rows: ['regular', 'test-vip-1', 'test-vip-2'].map((tierId, i) => ({
        pairGroup: 'g',
        tierId,
        zeroFee: false,
        makerBps: String(8 - i),
        takerBps: String(10 - i),
        minFee: null,
      })),
      tierProgram: {
        thresholds: [
          { tierId: 'test-vip-1', minVolume30d: '1000' },
          { tierId: 'test-vip-2', minVolume30d: '5000' },
        ],
        volumeQuotes: ['USDT'],
        snapshotTimeUtc: null,
        downgradeGraceDays: null,
        subAccounts: null,
        botsAndCopy: null,
        application: { proofTypes: ['application/pdf'], maxBytes: 4096 },
        trial,
      },
    }),
  );
const TRIAL = schedule({ tierId: 'test-vip-2', days: 30 });

let db: TestDatabase | undefined;
let stop: () => Promise<void> = async () => undefined;
const sql = () => {
  if (!db) throw new Error('database not ready');
  return db.sql;
};

beforeAll(async () => {
  const opened = await openTradeDatabase();
  db = opened.db;
  stop = opened.stop;
}, 120_000);
afterAll(async () => {
  await db?.drop();
  await stop();
}, 30_000);
beforeEach(async () => {
  for (const [table, trigger] of [
    ['vip_trials', 'vip_trials_append_only_trg'],
    ['vip_application_events', 'vip_application_events_append_only_trg'],
    ['vip_applications', 'vip_applications_status_only_trg'],
    ['vip_applications', 'vip_applications_status_forward_trg'],
  ] as const) {
    await sql().unsafe(`ALTER TABLE trade.${table} DISABLE TRIGGER ${trigger}`);
  }
  await sql()`TRUNCATE trade.vip_trials, trade.vip_application_events, trade.vip_applications, trade.operator_audit,
    trade.fee_tier_snapshots, trade.fee_tier_snapshot_runs`;
  for (const [table, trigger] of [
    ['vip_trials', 'vip_trials_append_only_trg'],
    ['vip_application_events', 'vip_application_events_append_only_trg'],
    ['vip_applications', 'vip_applications_status_only_trg'],
    ['vip_applications', 'vip_applications_status_forward_trg'],
  ] as const) {
    await sql().unsafe(`ALTER TABLE trade.${table} ENABLE TRIGGER ${trigger}`);
  }
});

let clock = new Date('2026-10-25T03:00:00.000Z');
function desk(fees: OwnerFeeSchedule, approvals = new MemoryApprovalBook(), key: Buffer | null = KEY) {
  return { approvals, admin: new VipReviewAdmin({ sql: sql(), approvals, proofKey: key, scheduleAt: async () => fees, now: () => clock }) };
}

async function apply(userId: string = ALICE, requestId = 'vip-request-1'): Promise<string> {
  const store = new VipApplicationStore(sql(), KEY);
  const { application } = await store.submit(userId, { proofTypes: ['application/pdf'], maxBytes: 4096 }, 'test-vip-review', {
    requestId,
    fileName: 'statement.pdf',
    contentType: 'application/pdf',
    bytesBase64: PDF.toString('base64'),
  });
  return application.id;
}

let approvalSeq = 0;
function approveReview(
  approvals: MemoryApprovalBook,
  applicationId: string,
  decision: VipDecision,
  trial: unknown,
  { approverId = APPROVER, reason = REASON } = {},
): { approvalId: string; operationId: string } {
  const approvalId = `approval-${++approvalSeq}`;
  const operationId = `operation-${approvalSeq}`;
  approvals.put({
    approvalId,
    actionType: VIP_REVIEW_ACTION,
    targetService: 'svc-trade',
    targetId: applicationId,
    expectedVersion: 'pending',
    payloadHash: payloadHash(vipReviewPayload({ applicationId, decision, reason, trial: trial as never })),
    requesterId: OP,
    approverId,
    operationId,
  });
  return { approvalId, operationId };
}

const counts = async () => {
  const [row] = await sql()<Array<{ events: number; trials: number; audits: number }>>`
    SELECT (SELECT count(*)::int FROM trade.vip_application_events) AS events,
           (SELECT count(*)::int FROM trade.vip_trials) AS trials,
           (SELECT count(*)::int FROM trade.operator_audit) AS audits`;
  return row!;
};

describe('deciding a VIP application', () => {
  it('answers the same approval sent twice at once with its one decision', async () => {
    const { admin, approvals } = desk(TRIAL);
    const id = await apply();
    const ids = approveReview(approvals, id, 'approve', { tierId: 'test-vip-2', days: 30 });
    const once = approvals.consume.bind(approvals);
    let first: Awaited<ReturnType<typeof once>> | undefined;
    approvals.consume = async (input) => (first ??= await once(input));
    const both = await Promise.all([
      admin.review(writer(), { applicationId: id, decision: 'approve', reason: REASON, ...ids }),
      admin.review(writer(), { applicationId: id, decision: 'approve', reason: REASON, ...ids }),
    ]);
    expect(both.map((r) => r.application.status)).toEqual(['approved', 'approved']);
    expect(await counts()).toMatchObject({ events: 2, trials: 1 });
  });

  it('answers the same approval whose twin is decided while it checks, not refusing the trial that twin granted', async () => {
    const approvals = new MemoryApprovalBook();
    const once = approvals.consume.bind(approvals);
    let consumed: Awaited<ReturnType<typeof once>> | undefined;
    approvals.consume = async (input) => (consumed ??= await once(input));
    const id = await apply();
    const ids = approveReview(approvals, id, 'approve', { tierId: 'test-vip-2', days: 30 });
    const send = () => admin.review(writer(), { applicationId: id, decision: 'approve', reason: REASON, ...ids });
    let twin: ReturnType<typeof send> | undefined;
    const admin = new VipReviewAdmin({
      sql: sql(),
      approvals,
      proofKey: KEY,
      now: () => clock,
      scheduleAt: async () => {
        if (!twin) await (twin = send());
        return TRIAL;
      },
    });
    const late = await send();
    expect([late.application.status, (await twin!).application.status]).toEqual(['approved', 'approved']);
    expect(await counts()).toMatchObject({ events: 2, trials: 1 });
  });
});
