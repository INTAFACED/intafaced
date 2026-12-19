import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';
import { configureFounderEnv, founderRequest, stubFounderFetch, TEST_FOUNDER_USER } from '@/testing/founder-request.test-util';

const FOUNDER = TEST_FOUNDER_USER;
const ok = (data: unknown) => Response.json({ result: { data } });
const trpcErr = (status: number, message: string, code = 'X') =>
  Response.json({ error: { message, code: -32603, data: { code, httpStatus: status } } }, { status });
const record = (over: Record<string, unknown> = {}) => ({
  maxBytes: null,
  allowedTypes: null,
  maxCount: null,
  missing: 'support.attachment_store',
  revision: 0,
  updatedAt: null,
  ...over,
});
const post = (body: unknown) =>
  POST(
    founderRequest('/api/support/attachments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
const set = { changes: { maxBytes: 1000 }, expectedRevision: 1, reason: 'first limit' };

beforeEach(() => {
  configureFounderEnv('http://edge:4000');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('POST attachments', () => {
  it('forwards approvalId and operationId on save, proposes and approves against svc-identity, and explains action_approval.missing', async () => {
    const approval = {
      approvalId: 'apr-1',
      operationId: 'op-1',
      actionType: 'support.attachment_settings.set',
      targetService: 'svc-support',
      targetId: 'support.attachment_settings.set',
      expectedVersion: '1',
      payloadHash: 'sha256:abc',
      requesterId: FOUNDER,
      approverId: null,
      policyVersion: 'v1',
      createdAt: '2026-12-03T03:00:00.000Z',
      expiresAt: '2026-12-03T03:10:00.000Z',
      status: 'PENDING',
    };
    const proposeFn = vi.fn(async (_url: string, _init?: RequestInit) => ok(approval));
    stubFounderFetch(proposeFn);
    const propRes = await post({ action: 'propose', ...set });
    expect(propRes.status).toBe(200);
    expect(proposeFn.mock.calls[0]![0]).toBe('http://edge:4000/api/identity/trpc/actionApproval.propose');

    const approveFn = vi.fn(async (_url: string, _init?: RequestInit) =>
      ok({ ...approval, status: 'APPROVED', approverId: '22222222-2222-4222-8222-222222222222' }),
    );
    stubFounderFetch(approveFn);
    const appRes = await post({ action: 'approve', ...set, approvalId: 'apr-1' });
    expect(appRes.status).toBe(200);
    expect(approveFn.mock.calls[0]![0]).toBe('http://edge:4000/api/identity/trpc/actionApproval.approve');

    const saveFn = vi.fn(async (_url: string, _init?: RequestInit) => ok(record({ maxBytes: 1000, revision: 2 })));
    stubFounderFetch(saveFn);
    const saveRes = await post({ ...set, approvalId: 'apr-1', operationId: 'op-1' });
    expect(saveRes.status).toBe(200);
    expect(JSON.parse(String(saveFn.mock.calls[0]![1]!.body))).toEqual({
      maxBytes: 1000,
      expectedRevision: 1,
      reason: 'first limit',
      approvalId: 'apr-1',
      operationId: 'op-1',
    });

    stubFounderFetch(
      vi.fn(async () => trpcErr(412, 'approvalId and operationId are required [action_approval.missing]', 'PRECONDITION_FAILED')),
    );
    const missing = await post(set);
    expect(missing.status).toBe(409);
    expect(await missing.json()).toMatchObject({ ok: false, refusal: { code: 'action_approval.missing', changed: 'no' } });
  });
});
