import { describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { MemoryApprovalBook, payloadHash } from '../admin/common.js';
import { registerInternalFundingRate } from './internal-funding-rate.js';
import { periodIdFor, type FundingRateEntry } from './funding-rate-source.js';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import { parseAmount } from '@intafaced/ledger-client';
import { planFundingSettlement } from './funding-settlement.js';

const SECRET = 'test-internal-secret-for-trade-funding-rate';
const PATH = '/internal/futures/funding-rate';

/** Test-only magnitude bound — NOT product law (D2). Allows 0.0001; refuses 1000000. */
const FIXTURE_FUNDING_MAX_ABS = '1';

function signed(payload: unknown): { headers: Record<string, string>; payload: string } {
  const raw = JSON.stringify(payload);
  return {
    headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-oracle', SECRET, raw) },
    payload: raw,
  };
}

function periodOf(payload: Record<string, unknown>): string {
  const marketId = String(payload.marketId);
  const named = typeof payload.periodId === 'string' ? payload.periodId.trim() : '';
  if (named) return named;
  const start = String(payload.periodStartIso);
  return periodIdFor(marketId, new Date(Date.parse(start)).toISOString());
}

function markOf(payload: Record<string, unknown>): string | null {
  const raw = typeof payload.markPrice === 'string' ? payload.markPrice.trim() : '';
  return raw.length > 0 ? raw : null;
}

let approvalSeq = 0;

/** Two bound four-eyes rows (two approvers), then one post that spends both. Replays of the same period send no new approval. */
async function withBoundApproval(app: FastifyInstance, approvals: MemoryApprovalBook, payload: Record<string, unknown>) {
  const marketId = String(payload.marketId);
  const rate = String(payload.rate);
  const periodId = periodOf(payload);
  const markPrice = markOf(payload);
  const approvalIds = [`apr-funding-${++approvalSeq}`, `apr-funding-${++approvalSeq}`];
  for (const [i, approvalId] of approvalIds.entries()) {
    approvals.put({
      approvalId,
      actionType: 'trade.funding_rate.publish',
      targetService: 'svc-trade',
      targetId: marketId,
      expectedVersion: periodId,
      payloadHash: payloadHash({
        actionType: 'trade.funding_rate.publish',
        marketId,
        periodId,
        rate,
        markPrice,
      }),
      requesterId: 'requester-1',
      approverId: `approver-${i + 2}`,
      operationId: `op-${approvalId}`,
    });
  }
  const second = await app.inject({
    method: 'POST',
    url: PATH,
    ...signed({ ...payload, approvals: approvalIds.map((approvalId) => ({ approvalId, operationId: `op-${approvalId}` })) }),
  });
  return { second };
}

async function build(publish: (e: FundingRateEntry) => void, maxAbsRate: string | null = FIXTURE_FUNDING_MAX_ABS) {
  const app = Fastify();
  const approvals = new MemoryApprovalBook();
  registerInternalFundingRate(app, {
    internalSecret: SECRET,
    publishFundingRate: publish,
    maxAbsRate,
    now: () => 1_700_000_000_000,
    approvals,
  });

  await app.ready();
  return { app, approvals };
}

describe('POST /internal/futures/funding-rate', () => {
  /**
   * The tick freezes a period before it posts, so a period id the funding door refuses strands the
   * period: the payer keeps the payment and the payee gets nothing. Every id the publisher accepts must be one
   * the door books, with real (UUID) position ids on both sides.
   */
  it('a period id the funding door would refuse is refused at publish, and nothing is published', async () => {
    const published: FundingRateEntry[] = [];
    const { app, approvals } = await build((e) => published.push(e));
    for (const periodId of ['m1:November close', 'm1:Nov\tclose', `m1:${'p'.repeat(108)}`]) {
      const { second: res } = await withBoundApproval(app, approvals, { marketId: 'm1', rate: '0.0001', periodId });
      expect(res.statusCode, periodId).toBe(400);
      expect(res.json()).toMatchObject({ error: 'trade.funding_rate_publish_invalid' });
      expect(res.json().message).toMatch(/funding door/);
    }
    expect(published).toEqual([]);
    await app.close();
  });

  it('the longest period id the publisher accepts settles through the funding door', async () => {
    const published: FundingRateEntry[] = [];
    const { app, approvals } = await build((e) => published.push(e));
    const periodId = `m1:${'p'.repeat(107)}`;
    const { second: res } = await withBoundApproval(app, approvals, { marketId: 'm1', rate: '0.0001', periodId });
    expect(res.statusCode).toBe(200);
    expect(published.map((e) => e.periodId)).toEqual([periodId]);
    const at = (positionId: string, userId: string, side: 'long' | 'short') => ({
      positionId,
      userId,
      side,
      size: parseAmount('1'),
      entryPrice: parseAmount('50000'),
      marginAsset: 'USDT',
    });
    const legs = planFundingSettlement({
      periodId: published[0]!.periodId,
      marketId: 'm1',
      rate: '0.0001',
      maxAbsRate: FIXTURE_FUNDING_MAX_ABS,
      positions: [
        at('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'long'),
        at('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '22222222-2222-4222-8222-222222222222', 'short'),
      ],
    });
    expect(legs).toHaveLength(1);
    expect(postRecipeRequest(legs[0]!.call).request.idempotencyKey).toBe(
      `futures.funding:${periodId}:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`,
    );
    await app.close();
  });
});
