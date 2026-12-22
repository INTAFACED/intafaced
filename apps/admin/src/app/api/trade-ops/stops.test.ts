import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as pauses } from './copy-bots-pauses/route';
import { POST as halts } from './quant-halts/route';
import { configureFounderEnv, founderRequest, stubFounderFetch, TEST_FOUNDER_USER as FOUNDER_A } from '@/testing/founder-request.test-util';

const FOUNDER_B = '22222222-2222-4222-8222-222222222222';
const REQUEST = '33333333-3333-4333-8333-333333333333';
const AT = '2026-12-22T00:00:00.000Z';

const request = {
  id: REQUEST,
  status: 'awaiting_second',
  approvalId: 'approval-1',
  proposedBy: FOUNDER_A,
  approverId: null,
  confirmedBy: null,
  requestedAt: AT,
  decidedAt: null,
};

// Each hash is what svc-trade's payloadHash gives for the same request: another one, and the service refuses the stop.
const STOPS = [
  {
    name: 'a pause of one symbol',
    route: pauses,
    path: '/api/trade-ops/copy-bots-pauses',
    calls: 'trade.copy.ops.pauses',
    actionType: 'trade.copy_bots_pause',
    request: { ...request, op: 'pause', scope: { kind: 'symbol', value: 'ETH/USDT' } },
    hash: 'sha256:5b02316f77aaba38afbd356977a9b70deb208b84e609d6846e4db641f1b5c7f9',
  },
  {
    name: 'a halt of every live strategy',
    route: halts,
    path: '/api/trade-ops/quant-halts',
    calls: 'trade.admin.quantLive',
    actionType: 'trade.quant_live_halt_all',
    request: {
      ...request,
      op: 'halt_all',
      haltId: null,
      userId: null,
      strategyId: null,
      reason: 'TEST stop',
      appliedRuns: null,
      appliedStrategies: null,
    },
    hash: 'sha256:17a47e5b7d5827bc2b0ab0f0f4d53972f5ecf37684c3d46e3c19bc93330da706',
  },
];

beforeEach(() => configureFounderEnv());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each(STOPS)('$name needs two founders', (stop) => {
  const confirmAs = async (userId: string) => {
    const writes: { url: string; body: unknown }[] = [];
    const answer = (json: unknown) => Response.json({ result: { data: { json } } });
    const approval = {
      approvalId: request.approvalId,
      actionType: stop.actionType,
      targetService: 'svc-trade',
      targetId: REQUEST,
      expectedVersion: 'running',
      payloadHash: stop.hash,
      requesterId: FOUNDER_A,
      approverId: null,
      policyVersion: 'v1',
      createdAt: AT,
      expiresAt: '2026-12-23T00:00:00.000Z',
      status: 'PENDING',
      operationId: 'operation-1',
    };
    stubFounderFetch(
      async (url, init) => {
        if (init?.method === 'POST') writes.push({ url: String(url), body: JSON.parse(String(init.body)) });
        if (String(url).includes('actionApproval.')) return answer(approval);
        return answer(init?.method === 'POST' ? { ...stop.request, status: 'applied', confirmedBy: userId } : stop.request);
      },
      { userId },
    );
    const init = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'confirm', requestId: REQUEST }),
    };
    const res = await stop.route(founderRequest(stop.path, init, { userId }));
    return { status: res.status, body: await res.json(), writes };
  };

  it('the founder who asked cannot confirm it, and nothing is sent', async () => {
    const { status, body, writes } = await confirmAs(FOUNDER_A);
    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'action_approval.same_person' });
    expect(writes).toEqual([]);
  });

  it('a second founder approves the exact request, and then it is applied', async () => {
    const { status, body, writes } = await confirmAs(FOUNDER_B);
    expect(status).toBe(200);
    expect(body).toMatchObject({ kind: 'ok', data: { status: 'applied', confirmedBy: FOUNDER_B } });
    expect(writes.map((w) => w.url)).toEqual([
      expect.stringContaining('actionApproval.approve'),
      expect.stringContaining(`${stop.calls.replace('trade.', '')}.confirm`),
    ]);
    expect(JSON.stringify(writes[0]!.body)).toContain(stop.hash);
    expect(JSON.stringify(writes[1]!.body)).toContain('operation-1');
  });
});
