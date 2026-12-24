import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { principalFor } from '../spot/testing.js';
import { MemoryApprovalBook, payloadHash } from './common.js';
import { TradeOpsAdmin } from './service.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));

const rawUrl = process.env.TEST_DATABASE_URL?.trim();
if (!rawUrl) throw new Error('TEST_DATABASE_URL is unset; this suite does not start Docker');
const url = (() => {
  const parsed = new URL(rawUrl);
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (name.endsWith('_test')) return rawUrl;
  parsed.pathname = '/intafaced_test';
  return parsed.toString();
})();

const OP = '33333333-3333-4333-8333-333333333333';
const APPROVER = '44444444-4444-4444-8444-444444444444';
const operator = () => principalFor(OP, ['admin:read']);
const operatorWriter = () => principalFor(OP, ['admin:read', 'admin:write']);
const REASON = 'publish the test rules';

const QUESTIONS = [
  {
    id: 'q1',
    prompt: 'TEST one',
    options: [
      { id: 'a', text: 'TEST a' },
      { id: 'b', text: 'TEST b' },
    ],
    correctOptionId: 'a',
  },
  {
    id: 'q2',
    prompt: 'TEST two',
    options: [
      { id: 'a', text: 'TEST a' },
      { id: 'b', text: 'TEST b' },
    ],
    correctOptionId: 'b',
  },
];

describe('who may trade derivatives: the published identity level (D-account-07)', () => {
  let db: TestDatabase;
  let book: MemoryApprovalBook;
  let admin: TradeOpsAdmin;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url, migrations });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
  }, 60_000);

  beforeEach(async () => {
    await db.sql`TRUNCATE
      trade.operator_audit,
      trade.operator_requests,
      trade.derivatives_eligibility_assessments,
      trade.derivatives_eligibility_rules
      RESTART IDENTITY CASCADE`;
    book = new MemoryApprovalBook();
    admin = new TradeOpsAdmin({
      sql: db.sql,
      approvals: book,
    });
  });

  function allow(
    approvalId: string,
    actionType: string,
    targetId: string,
    expectedVersion: string,
    body: unknown,
    approverId = APPROVER,
  ): void {
    book.put({
      approvalId,
      actionType,
      targetService: 'svc-trade',
      targetId,
      expectedVersion,
      payloadHash: payloadHash(body),
      requesterId: OP,
      approverId,
    });
  }

  function rulesBody(expectedVersion: string, over: Record<string, unknown> = {}) {
    return {
      actionType: 'trade.derivatives_eligibility_rules_set',
      expectedVersion,
      questions: QUESTIONS,
      passMark: 2,
      minKycTier: 'basic',
      reason: REASON,
      ...over,
    };
  }

  async function publishRules(expectedVersion: string, tag: string, over: Record<string, unknown> = {}) {
    allow(
      `ap-${tag}`,
      'trade.derivatives_eligibility_rules_set',
      'derivatives_eligibility_rules',
      expectedVersion,
      rulesBody(expectedVersion, over),
    );
    return admin.eligibilityRules.set(operatorWriter(), {
      questions: QUESTIONS,
      passMark: 2,
      minKycTier: 'basic',
      ...over,
      expectedVersion,
      reason: REASON,
      approvalId: `ap-${tag}`,
      clientRequestId: `req-${tag}`,
    } as never);
  }

  const auditRows = (kind: string) =>
    db.sql<Array<{ kind: string; operator_id: string; approver_id: string | null; object_id: string; detail: Record<string, unknown> }>>`
      SELECT kind, operator_id, approver_id, object_id, detail FROM trade.operator_audit WHERE kind = ${kind} ORDER BY occurred_at`;

  describe('eligibility rules', () => {
    it('reads blank before anything is published', async () => {
      expect(await admin.eligibilityRules.get(operator())).toMatchObject({
        version: null,
        reason: 'trade.identity_level_unset',
        questions: [],
        passMark: null,
        minKycTier: null,
      });
    });

    it('refuses incomplete content with eligibility_rules_incomplete and spends no approval', async () => {
      const call = (over: Record<string, unknown>, tag: string) => {
        allow(`ap-${tag}`, 'trade.derivatives_eligibility_rules_set', 'derivatives_eligibility_rules', '0', rulesBody('0', over));
        return admin.eligibilityRules.set(operatorWriter(), {
          questions: QUESTIONS,
          passMark: 2,
          minKycTier: 'basic',
          ...over,
          expectedVersion: '0',
          reason: REASON,
          approvalId: `ap-${tag}`,
          clientRequestId: `req-${tag}`,
        } as never);
      };
      await expect(call({ passMark: 0 }, 'a')).rejects.toMatchObject({ code: 'eligibility_rules_incomplete' });
      await expect(call({ passMark: 3 }, 'b')).rejects.toMatchObject({ code: 'eligibility_rules_incomplete' });
      await expect(call({ questions: [] }, 'c')).rejects.toMatchObject({ code: 'eligibility_rules_incomplete' });
      await expect(call({ minKycTier: '' }, 'd')).rejects.toMatchObject({ code: 'eligibility_rules_incomplete' });
      await expect(call({ questions: [{ ...QUESTIONS[0], correctOptionId: 'zz' }], passMark: 1 }, 'e')).rejects.toMatchObject({
        code: 'eligibility_rules_incomplete',
      });
      const [{ n }] = await db.sql<[{ n: number }]>`SELECT count(*)::int AS n FROM trade.derivatives_eligibility_rules`;
      expect(n).toBe(0);
    });

    it('publishes rules (four-eyes, audited without the scoring key), then a stale version refuses', async () => {
      const rules = await publishRules('0', 'r1');
      expect(rules).toMatchObject({ version: 1, passMark: 2, minKycTier: 'basic', operatorId: OP, approverId: APPROVER });
      const audit = await auditRows('derivatives_eligibility_rules.set');
      expect(audit).toHaveLength(1);
      expect(audit[0]!.detail).toMatchObject({ version: 1, questionCount: 2, passMark: 2, minKycTier: 'basic' });
      expect(JSON.stringify(audit[0]!.detail)).not.toContain('correctOptionId');
      await expect(publishRules('0', 'r2')).rejects.toMatchObject({ code: 'eligibility_rules_stale' });
      await expect(
        admin.eligibilityRules.set(operatorWriter(), {
          questions: QUESTIONS,
          passMark: 2,
          minKycTier: 'basic',
          expectedVersion: '1',
          reason: REASON,
          approvalId: 'none',
          clientRequestId: 'req-none',
        }),
      ).rejects.toMatchObject({ code: 'approval_missing' });
      await expect(db.sql`UPDATE trade.derivatives_eligibility_rules SET pass_mark = 1`).rejects.toThrow(/append-only/);
    });

    it('the newest published rules name the identity tier', async () => {
      await publishRules('0', 'r1', { minKycTier: 'full' });
      expect(await admin.eligibilityRules.get(operator())).toMatchObject({ version: 1, minKycTier: 'full' });
      await publishRules('1', 'r2', { minKycTier: 'basic' });
      expect(await admin.eligibilityRules.get(operator())).toMatchObject({ version: 2, minKycTier: 'basic' });
    });
  });
});
