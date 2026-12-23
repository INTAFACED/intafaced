import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeskRequest } from '@/lib/desk';
import { opsExecute, readCardStatusAnswer } from './execute';

const FOUNDER = '11111111-1111-4111-8111-111111111111';
const ctx = {
  session: {
    userId: FOUNDER,
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    expiresAt: '2030-01-01T00:00:00.000Z',
    issuedAt: '2026-01-01T00:00:00.000Z',
    csrf: 'c'.repeat(43),
  },
  config: { origin: 'https://admin.example', edgeUrl: 'http://edge:4000', key: Buffer.alloc(32, 1) },
};
const ids = { approvalId: 'appr_1', operationId: 'op_1' };
const ok = (data: unknown) => Response.json({ result: { data } });
const err = (status: number, message: string, code?: string) =>
  Response.json(
    { error: { message, code: -32603, data: { code: 'X', httpStatus: status, ...(code ? { cause: { code } } : {}) } } },
    { status },
  );

afterEach(() => vi.unstubAllGlobals());

describe('request kinds this executor does not own', () => {
  it('refuses a ledger request without sending anything', async () => {
    const fn = vi.fn();
    vi.stubGlobal('fetch', fn);
    expect(await opsExecute(ctx)({ kind: 'ledger.unfreeze', version: 'v' }, ids)).toMatchObject({ ok: false, refusal: { changed: 'no' } });
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('operator card freeze', () => {
  const CARD = '9f8e7d6c-1111-4222-8333-444455556666';
  const OTHER_CARD = '5a3b9c10-1111-4222-8333-444455556666';
  const freeze: DeskRequest = { kind: 'bank.card.status', cardId: CARD, status: 'frozen', reason: 'owner reported the card stolen' };
  it('sends the card, status, reason, both approval ids and a replay key to ops.setCardStatus as the founder', async () => {
    const fn = vi.fn(async (_u: string, _i?: RequestInit) => ok({ cardId: CARD, status: 'frozen', frozenBy: 'operator' }));
    vi.stubGlobal('fetch', fn);
    const reply = await opsExecute(ctx)(freeze, ids);
    expect(reply).toMatchObject({ ok: true, detail: expect.stringContaining('frozen by an operator') });
    const [url, init] = fn.mock.calls[0]!;
    expect(url).toBe('http://edge:4000/api/bank/trpc/ops.setCardStatus');
    expect(JSON.parse(String(init!.body))).toEqual({
      cardId: CARD,
      status: 'frozen',
      reason: 'owner reported the card stolen',
      ...ids,
      clientRequestId: 'op_1',
    });
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer founder-access-token');
  });
  it('running the same approved request twice sends the same replay key, so the service cannot act twice', async () => {
    const fn = vi.fn(async (_u: string, _i?: RequestInit) => ok({ cardId: CARD, status: 'frozen', frozenBy: 'operator' }));
    vi.stubGlobal('fetch', fn);
    await opsExecute(ctx)(freeze, ids);
    await opsExecute(ctx)(freeze, ids);
    const keys = fn.mock.calls.map(([, init]) => (JSON.parse(String(init!.body)) as { clientRequestId: string }).clientRequestId);
    expect(keys[0]).toBe(keys[1]);
  });
  it('counts as done only when the returned card is the one asked for in the state asked for', async () => {
    for (const body of [
      { cardId: CARD, status: 'active', frozenBy: null },
      { cardId: OTHER_CARD, status: 'frozen', frozenBy: 'operator' },
    ]) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ok(body)),
      );
      expect(await opsExecute(ctx)(freeze, ids)).toMatchObject({ ok: false, refusal: { changed: 'unknown' } });
    }
  });
  it('a session without the treasury permission is told what it lacks and nothing changed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => err(403, 'Missing scope admin:treasury')),
    );
    const reply = await opsExecute(ctx)(freeze, ids);
    expect(reply).toMatchObject({
      ok: false,
      refusal: { title: 'Your console session does not have bank treasury permission', changed: 'no' },
    });
    if (!reply.ok) expect(reply.refusal.body).toContain('admin:treasury');
  });
  it('an answer in an unknown shape is an unknown outcome, not success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ok({ card: 'frozen' })),
    );
    expect(await opsExecute(ctx)(freeze, ids)).toMatchObject({ ok: false, refusal: { changed: 'unknown' } });
  });
  it('an approval the second founder has not given is the typed refusal, nothing changed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => err(412, 'identity refused [action_approval.not_approved]')),
    );
    expect(await opsExecute(ctx)(freeze, ids)).toMatchObject({
      ok: false,
      refusal: { code: 'action_approval.not_approved', changed: 'no' },
    });
  });
  it('a second factor that is missing is shown as a refusal, never as success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => err(401, 'mfa required')),
    );
    expect(await opsExecute(ctx)(freeze, ids)).toMatchObject({ ok: false, refusal: { changed: 'no' } });
  });
  it('a dropped connection on a write is "outcome unknown"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('socket hang up'))),
    );
    expect(await opsExecute(ctx)(freeze, ids)).toMatchObject({ ok: false, refusal: { changed: 'unknown' } });
  });
  it('reads only an exact answer', () => {
    expect(readCardStatusAnswer({ cardId: CARD, status: 'frozen', frozenBy: 'operator' })).toEqual({
      cardId: CARD,
      status: 'frozen',
      frozenBy: 'operator',
    });
    expect(readCardStatusAnswer({ cardId: CARD, status: 'active', frozenBy: null })).toMatchObject({ frozenBy: null });
    expect(readCardStatusAnswer({ cardId: CARD, status: 'active' })).toBeNull();
    expect(readCardStatusAnswer({ cardId: 1, status: 'active', frozenBy: null })).toBeNull();
  });
});
