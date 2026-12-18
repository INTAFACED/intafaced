import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { proposeInputFor } from '@/lib/desk/approval-hash';
import { type DeskRequest } from '@/lib/desk/approval-packet';
import { CONTROL_ID, runView } from '@/lib/ledger/reconciliation-fixtures.test-util';
import { POST } from './route';
import { treasuryToken } from '@/testing/recon-alert-fixtures.test-util';
import { configureFounderEnv, founderRequest, stubFounderFetch, TEST_FOUNDER_USER } from '@/testing/founder-request.test-util';

const FOUNDER = TEST_FOUNDER_USER;
const TREASURY = treasuryToken(FOUNDER);
const original = { ...process.env };
const runNow: DeskRequest = {
  kind: 'ledger.reconciliation_control.run',
  controlId: CONTROL_ID,
  version: '3',
  asOf: 'now',
  margin: 'unset',
  reason: 'LOCAL TEST run the USDT floor control',
};
const PHRASE = 'RUN CONTROL 0b4f6c2e';
const post = (body: unknown) =>
  POST(
    founderRequest('/api/ledger-reconciliation/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
const approvalRow = (request: DeskRequest) => ({
  approvalId: 'appr_1',
  operationId: 'op_1',
  ...proposeInputFor(request),
  requesterId: FOUNDER,
  approverId: null,
  createdAt: '2026-10-24T06:00:00.000Z',
  expiresAt: '2026-10-24T06:10:00.000Z',
  status: 'PENDING',
});

beforeEach(() => {
  configureFounderEnv('http://isolated-edge:4000');
  process.env.ADMIN_TREASURY_TOKEN = TREASURY;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  process.env = { ...original };
});

describe('control run: the two-founder steps', () => {
  it('a founder who does not hold the treasury credential may still ask, but running sends nothing and says whose it is', async () => {
    process.env.ADMIN_TREASURY_TOKEN = treasuryToken('22222222-2222-4222-8222-222222222222');
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(runView({ outsideSide: 'unset' })));
    stubFounderFetch(fn);
    const res = await post({ step: 'execute', request: runNow, confirm: PHRASE, approvalId: 'appr_1', operationId: 'op_1' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, refusal: { code: 'admin.treasury_holder_mismatch', changed: 'no' } });
    expect(fn).not.toHaveBeenCalled();
    fn.mockResolvedValue(Response.json({ result: { data: { ...approvalRow(runNow), approverId: FOUNDER, status: 'APPROVED' } } }));
    const packet = (await (await post({ step: 'propose', request: runNow, confirm: PHRASE })).json()).packet;
    expect(typeof packet).toBe('string');
    expect(fn.mock.calls[0]![0]).toBe('http://isolated-edge:4000/api/identity/trpc/actionApproval.propose');
  });
  it('run sends the approved run on the treasury transport and reports the stored run', async () => {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(runView({ outsideSide: 'unset' })));
    stubFounderFetch(fn);
    const res = await post({ step: 'execute', request: runNow, confirm: PHRASE, approvalId: 'appr_1', operationId: 'op_1' });
    expect(res.status).toBe(200);
    expect((await res.json()).detail).toContain('Outside side: unset');
    const [url, init] = fn.mock.calls[0]!;
    expect(url).toBe('http://isolated-edge:4000/admin/ledger/reconciliation/controls/run');
    expect((init!.headers as Record<string, string>).authorization).toBe(`Bearer ${TREASURY}`);
    expect(JSON.parse(init!.body as string)).toEqual({
      controlId: CONTROL_ID,
      reason: 'LOCAL TEST run the USDT floor control',
      approvalId: 'appr_1',
      operationId: 'op_1',
    });
  });
});
