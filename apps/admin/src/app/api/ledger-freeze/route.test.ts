import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';
import { proposeInputFor } from '@/lib/desk/approval-hash';
import { type DeskRequest } from '@/lib/desk/approval-packet';
import { configureFounderEnv, founderRequest, stubFounderFetch, TEST_FOUNDER_USER } from '@/testing/founder-request.test-util';

const FOUNDER = TEST_FOUNDER_USER;
const original = { ...process.env };
const VERSION = '2026-10-17 03:00:00.123456+00';
const freeze: DeskRequest = { kind: 'ledger.freeze', reason: 'reconciliation mismatch on USD', version: VERSION };
const unfreeze: DeskRequest = { kind: 'ledger.unfreeze', version: VERSION };
const post = (body: unknown, opts?: Parameters<typeof founderRequest>[2]) =>
  POST(
    founderRequest(
      '/api/ledger-freeze',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      opts,
    ),
  );
const get = (opts?: Parameters<typeof founderRequest>[2]) => GET(founderRequest('/api/ledger-freeze', {}, opts));
const record = (frozen: boolean, extra: Record<string, unknown> = {}) => ({
  frozen,
  reason: frozen ? (freeze.kind === 'ledger.freeze' ? freeze.reason : null) : null,
  actor: 'operator',
  changedAt: '2026-10-17T03:00:00.000Z',
  ...extra,
});
const approvalRow = (request: DeskRequest) => {
  const p = proposeInputFor(request);
  return {
    approvalId: 'appr_1',
    operationId: 'op_1',
    ...p,
    requesterId: FOUNDER,
    approverId: null,
    createdAt: '2026-10-17T03:00:00.000Z',
    expiresAt: '2026-10-17T03:10:00.000Z',
    status: 'PENDING',
  };
};

beforeEach(() => {
  configureFounderEnv('http://isolated-edge:4000');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  process.env = { ...original };
});

describe('ledger GET', () => {
  it('malformed 2xx read becomes 502 rather than default not-frozen', async () => {
    stubFounderFetch(vi.fn(async () => Response.json({})));
    const res = await get();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ kind: 'invalid_response', state: null, upstreamStatus: 200 });
  });
});

describe('ledger POST refuses before it sends anything', () => {
  const never = () => {
    const fn = vi.fn();
    stubFounderFetch(fn);
    return fn;
  };
  it('the old single-call body is not accepted: there is no one-person freeze', async () => {
    const fn = never();
    for (const body of [null, [], {}, { frozen: true, reason: 'reconciliation mismatch on USD' }, { frozen: false }]) {
      const res = await post(body);
      expect(res.status).toBe(400);
    }
    expect(fn).not.toHaveBeenCalled();
  });
  it('a wrong phrase is refused: freeze needs FREEZE LEDGER and unfreeze needs UNFREEZE LEDGER', async () => {
    const fn = never();
    expect((await post({ step: 'propose', request: freeze, confirm: 'UNFREEZE LEDGER' })).status).toBe(400);
    expect((await post({ step: 'propose', request: unfreeze, confirm: 'FREEZE LEDGER' })).status).toBe(400);
    expect((await post({ step: 'propose', request: freeze, confirm: 'freeze ledger' })).status).toBe(400);
    expect(fn).not.toHaveBeenCalled();
  });
  it('a console with no key of its own asks for the yes of a second founder and reads the state, as the founder who is signed in', async () => {
    delete process.env.ADMIN_TREASURY_TOKEN;
    const fn = vi.fn(async (url: string, _init?: RequestInit) =>
      Response.json(url.endsWith('/admin/ledger/freeze') ? record(true) : { result: { data: approvalRow(unfreeze) } }),
    );
    stubFounderFetch(fn);
    expect((await get()).status).toBe(200);
    expect((await post({ step: 'propose', request: unfreeze, confirm: 'UNFREEZE LEDGER' })).status).toBe(200);
    expect(fn).toHaveBeenCalledTimes(2);
    for (const [, init] of fn.mock.calls) expect(new Headers(init!.headers).get('authorization')).toBe('Bearer founder-access-token');
  });
  it('nobody who is not signed in reads whether the books stand still', async () => {
    const fn = never();
    expect((await get({ signedIn: false })).status).toBe(401);
    expect(fn).not.toHaveBeenCalled();
  });
  it('a second founder can still say no', async () => {
    const fn = vi.fn(async () =>
      Response.json({
        result: { data: { ...approvalRow(freeze), status: 'REJECTED', approverId: '22222222-2222-4222-8222-222222222222' } },
      }),
    );
    stubFounderFetch(fn);
    expect((await post({ step: 'reject', request: freeze, approvalId: 'appr_1' })).status).toBe(200);
  });
});

describe('ledger POST runs the two-founder steps', () => {
  it('executing a freeze sends the trimmed reason and the approval ids to the edge with the sign-in of the founder', async () => {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ ...record(true), confirmOperatorId: 'checker' }));
    stubFounderFetch(fn);
    const res = await post({
      step: 'execute',
      request: { ...freeze, reason: '  reconciliation mismatch on USD  ' },
      confirm: 'FREEZE LEDGER',
      approvalId: 'appr_1',
      operationId: 'op_1',
    });
    expect(await res.json()).toMatchObject({ ok: true, step: 'execute' });
    const [url, init] = fn.mock.calls[0]!;
    expect(url).toBe('http://isolated-edge:4000/admin/ledger/freeze');
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer founder-access-token');
    expect(JSON.parse(init!.body as string)).toEqual({
      reason: 'reconciliation mismatch on USD',
      approvalId: 'appr_1',
      operationId: 'op_1',
    });
  });

  it('executing an unfreeze sends no reason and posts to unfreeze', async () => {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ ...record(false), confirmOperatorId: 'checker' }));
    stubFounderFetch(fn);
    const res = await post({ step: 'execute', request: unfreeze, confirm: 'UNFREEZE LEDGER', approvalId: 'appr_1', operationId: 'op_1' });
    expect(await res.json()).toMatchObject({ ok: true });
    expect(fn.mock.calls[0]![0]).toBe('http://isolated-edge:4000/admin/ledger/unfreeze');
    expect(JSON.parse(fn.mock.calls[0]![1]!.body as string)).toEqual({ approvalId: 'appr_1', operationId: 'op_1' });
  });

  it('a 200 that shows the wrong state is not reported as applied', async () => {
    stubFounderFetch(vi.fn(async () => Response.json(record(false))));
    const res = await post({ step: 'execute', request: freeze, confirm: 'FREEZE LEDGER', approvalId: 'appr_1', operationId: 'op_1' });
    expect(await res.json()).toMatchObject({ ok: false, refusal: { changed: 'unknown' } });
  });

  it('a dropped connection is "not known"', async () => {
    stubFounderFetch(
      vi.fn(async () => {
        throw new Error('socket hang up');
      }),
    );
    const res = await post({ step: 'execute', request: unfreeze, confirm: 'UNFREEZE LEDGER', approvalId: 'appr_1', operationId: 'op_1' });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ refusal: { changed: 'unknown' } });
  });
});
