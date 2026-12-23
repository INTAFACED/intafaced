import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { CommittedOperationAdmission } from '@intafaced/contracts';
import {
  MemoryLedger,
  parseAmount,
  positionCollateralAccount,
  recipes,
  type LedgerClient,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import { PositionService } from '../controls/test-admission.js';
import { principalFor } from '../spot/testing.js';
import { memoryMarkBook } from '../futures/mark-source.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from '../futures/profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from '../futures/initial-margin.test-harness.js';
import { derivativesAccessGate } from '../futures/derivatives-access.js';
import { assertIdentityLevel, sqlEligibilityStore } from '../futures/derivatives-eligibility.js';
import type { TradingAdmissionPort } from '../controls/trading-controls.js';
import { MemoryApprovalBook, payloadHash } from './common.js';
import { TradeOpsAdmin } from './service.js';
import { tradeLedgerOver } from '../trade-ledger.js';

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

const ALICE = '11111111-1111-4111-8111-111111111111';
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
      reconcileOrder: async () => {
        throw new Error('unused');
      },
      cancelOrder: async () => {
        throw new Error('unused');
      },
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
      await expect(assertIdentityLevel(sqlEligibilityStore(db.sql), { userId: ALICE, tier: 'full' })).rejects.toMatchObject({
        code: 'trade.identity_level_unset',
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

    it('the newest published rules name the identity tier, read through the durable store', async () => {
      const store = sqlEligibilityStore(db.sql);
      await publishRules('0', 'r1', { minKycTier: 'full' });
      await expect(assertIdentityLevel(store, { userId: ALICE, tier: 'basic' })).rejects.toMatchObject({
        code: 'trade.identity_level_insufficient',
        detail: { requiredTier: 'full', currentTier: 'basic' },
      });
      await expect(assertIdentityLevel(store, { userId: ALICE, tier: 'full' })).resolves.toBeUndefined();
      await publishRules('1', 'r2', { minKycTier: 'basic' });
      await expect(assertIdentityLevel(store, { userId: ALICE, tier: 'basic' })).resolves.toBeUndefined();
    });
  });

  describe('the gate in front of PositionService.open', () => {
    const MARKS = memoryMarkBook();
    const profitSource = profitSourceFromConfig(formatAccountRef(recipeProfitFundingAccount('USDT')));
    const input = {
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long' as const,
      size: 1n,
      leverage: TEST_MAX_LEVERAGE_AMOUNT,
      clientOpenId: 'open-1',
    };

    const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const NOW = new Date('2026-10-20T12:00:00Z');
    const savedFutures = process.env.TRADE_FUTURES_ENABLED;
    const savedJobs = process.env.TRADE_FUTURES_JOBS_ENABLED;

    beforeEach(async () => {
      await db.sql`TRUNCATE trade.positions, trade.markets RESTART IDENTITY CASCADE`;
      await db.sql`
        INSERT INTO trade.markets (
          id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
          maker_bps, taker_bps, status, display_name, listed_at
        ) VALUES (${MARKET}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now())
      `;
    });

    afterEach(() => {
      if (savedFutures === undefined) delete process.env.TRADE_FUTURES_ENABLED;
      else process.env.TRADE_FUTURES_ENABLED = savedFutures;
      if (savedJobs === undefined) delete process.env.TRADE_FUTURES_JOBS_ENABLED;
      else process.env.TRADE_FUTURES_JOBS_ENABLED = savedJobs;
    });

    function positions(
      gate?: Parameters<typeof derivativesAccessGate>[0] | ((s: never) => Promise<void>),
      extra: { ledger?: MemoryLedgerBook; accountAdmission?: TradingAdmissionPort } = {},
    ) {
      return new PositionService(db.sql, tradeLedgerOver(extra.ledger ?? new MemoryLedger()), {
        marks: MARKS.source(),
        profitSource,
        maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
        now: () => NOW,
        ...(extra.accountAdmission ? { accountAdmission: extra.accountAdmission } : {}),
        ...(gate ? { assertDerivativesAccess: typeof gate === 'function' ? (gate as never) : derivativesAccessGate(gate) } : {}),
      });
    }

    it('production wiring on an empty deployment refuses on the blank tier, never on a quiz', async () => {
      const service = positions({ eligibility: sqlEligibilityStore(db.sql) });
      await expect(service.open(input, principalFor(ALICE), { region: 'DE' })).rejects.toMatchObject({
        code: 'trade.identity_level_unset',
      });
      await publishRules('0', 'empty-tier', { minKycTier: 'basic' });
      await expect(service.open(input, principalFor(ALICE), { region: 'DE' })).rejects.toMatchObject({ code: 'trade.mark_missing' });
    });

    it('with real stores the only refusal is the identity tier the rules name', async () => {
      const eligibility = sqlEligibilityStore(db.sql);
      const service = positions({ eligibility });
      const alice = principalFor(ALICE);
      await publishRules('0', 'r1', { minKycTier: 'full' });
      await expect(service.open(input, alice, { region: 'FR' })).rejects.toMatchObject({ code: 'trade.identity_level_insufficient' });
      const full = { ...alice, tier: 'full' as const };
      await expect(service.open(input, full, { region: 'DE' })).rejects.toMatchObject({ code: 'trade.mark_missing' });
    });

    it('a closing or reducing action never reaches the gate', async () => {
      const gate = vi.fn(async () => {
        throw new Error('gate must not run for a reducing or closing action');
      });
      const service = positions(gate);
      await expect(service.open({ ...input, reduceOnly: true }, principalFor(ALICE))).rejects.toMatchObject({
        code: 'trade.reduce_only_would_increase',
      });
      await expect(service.open(input, principalFor(ALICE))).rejects.toThrow('gate must not run');
      expect(gate).toHaveBeenCalledTimes(1);
      await expect(service.close(ALICE, '99999999-9999-4999-8999-999999999999')).rejects.toMatchObject({
        code: 'trade.position_not_found',
      });
      expect(gate).toHaveBeenCalledTimes(1);
    });

    it('an open admitted and locked before a crash finishes on retry after new rules raise the tier', async () => {
      process.env.TRADE_FUTURES_ENABLED = 'true';
      process.env.TRADE_FUTURES_JOBS_ENABLED = 'true';
      MARKS.set({ marketId: MARKET, symbol: 'BTC/USDT-PERP', price: '100', quality: 'mid', asOfMs: NOW.getTime() });
      const eligibility = sqlEligibilityStore(db.sql);
      await publishRules('0', 'crash-r1', { minKycTier: 'full' });

      const memory = new MemoryLedger();
      await memory.post(
        recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: parseAmount('1000'), rail: 'test', railRef: 'crash-fund' }),
      );
      let crash = true;
      const ledger = {
        ...memory,
        post: async (request: PostRequest) => {
          const tx = await memory.post(request);
          if (request.reason === 'futures.margin.lock' && crash) {
            crash = false;
            throw new Error('crashed after the margin lock');
          }
          return tx;
        },
        balance: (ref: Parameters<LedgerClient['balance']>[0]) => memory.balance(ref),
        balances: (...args: Parameters<LedgerClient['balances']>) => memory.balances(...args),
      } as MemoryLedgerBook;
      const admitted = new Map<string, { payload: unknown; admission: CommittedOperationAdmission; grantId: string }>();
      const accountAdmission: TradingAdmissionPort = {
        async admit(principal, { kind }, businessId, payload) {
          const admission = {
            operation: { service: 'svc-trade', kind, userId: principal.userId },
            businessId,
            payloadHash: 'sha256:eligibility-test',
            status: 'committed',
            admissionId: `adm-${businessId}`,
            admittedAt: NOW.toISOString(),
            identityVersion: '0',
            restrictionVersion: '0',
          } as CommittedOperationAdmission;
          if (!admitted.has(`${principal.userId}:${businessId}`)) {
            admitted.set(`${principal.userId}:${businessId}`, { payload, admission, grantId: admission.admissionId });
          }
          return admission;
        },
        async admitStanding() {
          throw new Error('no standing instruction here');
        },
        async original(userId, businessId) {
          return admitted.get(`${userId}:${businessId}`) ?? null;
        },
        async resolve(userId, businessId) {
          return admitted.get(`${userId}:${businessId}`) ?? null;
        },
      };
      const service = positions({ eligibility }, { ledger, accountAdmission });
      const alice = { ...principalFor(ALICE), tier: 'full' as const };
      const open = { ...input, size: parseAmount('0.1') };

      await expect(service.open(open, alice, { region: 'DE' })).rejects.toThrow('crashed after the margin lock');
      expect(await db.sql`SELECT 1 FROM trade.positions WHERE user_id = ${ALICE}`).toHaveLength(0);

      await publishRules('1', 'crash-r2', { minKycTier: 'institutional' });
      await expect(service.open({ ...open, clientOpenId: 'open-2' }, alice, { region: 'DE' })).rejects.toMatchObject({
        code: 'trade.identity_level_insufficient',
      });
      const position = await service.open(open, alice, { region: 'DE' });
      const rows = await db.sql<{ id: string; margin_current: string }[]>`
        SELECT id, margin_current FROM trade.positions WHERE user_id = ${ALICE}
      `;
      expect(rows.map((r) => r.id)).toEqual([position.id]);
      expect((await memory.balance(positionCollateralAccount(ALICE, 'USDT', position.id!))).amount).toBe(
        parseAmount(rows[0]!.margin_current),
      );
    });

    it('the gate receives the user, the principal tier and the request region', async () => {
      const gate = vi.fn(async () => {
        throw new Error('stop');
      });
      const service = positions(gate);
      await expect(service.open(input, { ...principalFor(ALICE), tier: 'full' }, { region: 'GB' })).rejects.toThrow('stop');
      expect(gate).toHaveBeenCalledWith({ userId: ALICE, tier: 'full', region: 'GB' });
    });
  });
});
